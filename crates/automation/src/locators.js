// This function is serialized and evaluated in each target frame.
function resolveLocator({steps,op,arg}) {
  const visible=el=>{
    const r=el.getBoundingClientRect();
    return r.width>0 && r.height>0 && getComputedStyle(el).visibility==="visible";
  };
  function matches(text,rule){
    if(rule.re)return new RegExp(rule.re,rule.flags).test(text);
    text=text.trim().replace(/\s+/g," ");
    return rule.exact?text===rule.text:text.toLowerCase().includes(rule.text.toLowerCase());
  }
  function query(root,steps){
    let found=[root];
    for(const step of steps){
      if(step.kind==="nth"){found=[found.at(step.index)].filter(Boolean);continue}
      if(step.kind==="or"){found=[...new Set([...found,...query(root,step.other)])];continue}
      if(step.kind==="filter"){
        found=found.filter(e=>(step.visible===undefined||visible(e)===step.visible)
          && (!step.has||query(e,step.has).length) && (!step.text||matches(e.textContent||"",step.text)));
        continue;
      }
      found=[...new Set(found.flatMap(el=>{
        if(step.kind==="css"){
          if(/^(\.\.\/)*\.\.$/.test(step.selector))return [step.selector.split("/").reduce(node=>node?.parentElement,el)].filter(Boolean);
          return [...el.querySelectorAll(step.selector)];
        }
        const items=[...el.querySelectorAll("*")].filter(e=>!["SCRIPT","STYLE","HEAD","TITLE","NOSCRIPT"].includes(e.tagName));
        if(step.kind==="placeholder")return items.filter(e=>e.hasAttribute("placeholder")&&matches(e.placeholder,step.rule));
        if(step.kind==="role"){
          const roles={BUTTON:"button",A:"link",INPUT:"textbox",TEXTAREA:"textbox",SELECT:"combobox",OPTION:"option",IMG:"img"};
          return items.filter(e=>(e.getAttribute("role")||(["checkbox","radio"].includes(e.type)?e.type:roles[e.tagName]))===step.role
            && (!step.rule || matches(e.getAttribute("aria-label")||e.innerText||e.alt||"",step.rule)));
        }
        const hits=items.filter(e=>matches(e.textContent||"",step.rule));
        return hits.filter(e=>!hits.some(c=>c!==e&&e.contains(c)));
      }))];
    }
    return found;
  }
  const items=query(document,steps),el=items[0];
  if(op==="count")return items.length;
  if(items.length>1)throw Error("strict mode violation: "+items.length+" elements");
  if(op==="state")return {attached:!!el,visible:!!el && visible(el),enabled:!!el && !el.matches(":disabled")};
  if(!el)return {found:false};
  if(op==="point"){
    if(!visible(el)||el.matches(":disabled"))return {found:false};
    el.scrollIntoView({block:"center",inline:"center"});
    const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(!el.contains(document.elementFromPoint(x,y)))return {found:false};
    return {found:true,value:{x,y}};
  }
  if(op==="focus"){el.focus();if(arg==="select"&&el.select)el.select();}
  return {found:true,value:op==="attribute"?el.getAttribute(arg):el[op]};
}
function locators(evaluate,send,timeout,offset=async()=>({x:0,y:0}),revision=()=>0){
  const rule=(text,o)=>text instanceof RegExp?{re:text.source,flags:text.flags}:{text:String(text),exact:o?.exact};
  function build(steps){
    const next=step=>build([...steps,step]);
    const read=async(op,arg)=>{
      const end=Date.now()+Math.min(1500,timeout());
      for(;;){
        try{return await evaluate(resolveLocator,{steps,op,arg})}
        catch(e){
          if(Date.now()>=end||!/context.*destroyed|Cannot find context|Inspected target navigated/i.test(e.message))throw e;
          await delay(25);
        }
      }
    };
    async function until(op,options={},arg){
      const deadline=Date.now()+(options.timeout??timeout());
      let prev;
      do{
        const result=await read(op,arg);
        if(op==="state"){
          const {attached,visible}=result;
          if(({visible,hidden:!visible,attached,detached:!attached})[options.state??"visible"])return;
        }else if(result.found){
          if(op!=="point")return result.value;
          if(prev&&prev.x===result.value.x&&prev.y===result.value.y){
            const d=await offset();
            return {x:prev.x+d.x,y:prev.y+d.y};
          }
          prev=result.value;
        }
        await delay(32);
      }while(Date.now()<deadline);
      throw Error("locator timeout: "+JSON.stringify(steps));
    }
    return {
      steps,locator:selector=>next({kind:"css",selector}),
      getByPlaceholder:(text,o)=>next({kind:"placeholder",rule:rule(text,o)}),
      getByText:(text,o)=>next({kind:"text",rule:rule(text,o)}),
      getByRole:(role,o)=>next({kind:"role",role,rule:o?.name?rule(o.name,o):null}),
      filter:o=>next({kind:"filter",visible:o.visible,has:o.has?.steps,text:o.hasText?rule(o.hasText):null}),
      or:other=>next({kind:"or",other:other.steps}),
      first:()=>next({kind:"nth",index:0}),last:()=>next({kind:"nth",index:-1}),nth:index=>next({kind:"nth",index}),
      waitFor:o=>until("state",o),count:async()=>{
        // Never return matches from a replacement document for a query started on the previous one.
        const start=revision();
        const n=await read("count");
        return start===revision()?n:0;
      },isVisible:async()=>(await read("state")).visible,
      isEnabled:async()=>(await read("state")).enabled,textContent:o=>until("textContent",o),
      inputValue:o=>until("value",o),innerText:o=>until("innerText",o),
      getAttribute:(key,o)=>until("attribute",o,key),
      async click(o={}){
        const pt=await until("point",o);
        if(o.trial)return;
        for(const type of ["mousePressed","mouseReleased"])
          await send("Input.dispatchMouseEvent",{type,...pt,button:o.button||"left",clickCount:1});
      },
      async check(o){if(!await until("checked",o))await this.click(o)},
      async hover(o){await send("Input.dispatchMouseEvent",{type:"mouseMoved",...await until("point",o)})},
      async press(key,o){await until("focus",o);await pressKey(send,key)},
      async fill(text,o){
        await until("point",o);
        await until("focus",o,"select");
        if(!text)return pressKey(send,"Backspace");
        await send("Input.insertText",{text:String(text)});
      }
    };
  }
  return build([]);
}
async function pressKey(send,key){
  const code=({Enter:13,Tab:9,Escape:27,Backspace:8,Space:32})[key]||key.toUpperCase().charCodeAt(0);
  for(const type of ["keyDown","keyUp"])await send("Input.dispatchKeyEvent",{type,key,windowsVirtualKeyCode:code,text:type==="keyDown"?(key==="Enter"?"\r":key.length===1?key:""):""});
}
