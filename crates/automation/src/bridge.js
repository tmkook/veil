let sequence = 0;
const pending = new Map(), timers = new Map(), sessions = new Map();
function rpc(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, {resolve, reject});
    sendCDP(JSON.stringify({id, method, params, sessionId}));
  });
}
function setTimeout(fn, ms = 0, ...args) {
  const id = ++sequence;
  timers.set(id, {at:Date.now()+ms, fn:()=>fn(...args)});
  return id;
}
function clearTimeout(id) { timers.delete(id); }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function tick(packet) {
  if (packet) {
    const { id, error, result, method, params, sessionId } = JSON.parse(packet);
    if (pending.has(id)) {
      const job = pending.get(id);
      pending.delete(id);
      if (error) job.reject(new Error(error.message));
      else job.resolve(result);
    } else sessions.get(sessionId)?.(method, params);
  }
  for (const [id,timer] of [...timers]) if (timer.at <= Date.now() && timers.delete(id)) timer.fn();
}
const crypto={randomUUID:uuid};
class URL {
  constructor(raw,base=""){
    const parsed=urlParts(String(raw),String(base));
    if(!parsed)throw TypeError("Invalid URL");
    Object.assign(this,JSON.parse(parsed));
    this.searchParams={get:key=>this.params.find(([k])=>k===key)?.[1]??null};
  }
  toString(){return this.href}
}
globalThis.sleep=delay;
const tabs=new Map();
sessions.set(undefined,(method,{targetInfo:t,targetId})=>{
  if(method==="Target.targetCreated" && t.type==="page" && tabs.has(t.openerId)){
    const parent=tabs.get(t.openerId);
    launch({targetId:t.targetId}).then(child=>parent.emit("popup",child));
  }
  if(method==="Target.targetDestroyed")tabs.delete(targetId);
});
async function launch({closeAfter=false,targetId,headless}={}){
  if(typeof closeAfter!=="boolean" || (headless!==undefined && typeof headless!=="boolean"))throw Error("script-fields");
  acquire(Boolean(launchMode||headless),closeAfter);
  if(!targetId)({targetId}=await rpc("Target.createTarget",{url:"about:blank"}));
  const {sessionId}=await rpc("Target.attachToTarget",{targetId,flatten:true});
  const send=(method,params)=>rpc(method,params,sessionId);
  const listeners=new Map(),events=new Map(),frames=new Map(),contexts=new Map();
  let url="about:blank",timeout=10000,mainId;
  const childSessions=new Map();
  const subscribe=(map,event,cb)=>{
    if(!map.has(event))map.set(event,new Set());
    const set=map.get(event);
    set.add(cb);return ()=>set.delete(cb);
  };
  const emit=(event,value)=>{for(const cb of events.get(event)??[])cb(value)};
  const listen=(event,cb)=>subscribe(events,event,cb);
  const on=(method,cb)=>subscribe(listeners,method,cb);
  sessions.set(sessionId,(method,params)=>{
    for(const handler of listeners.get(method)??[])handler(params);
  });
  const wait=(event,ms)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{off();reject(Error(event+" timeout"))},ms);
    const off=on(event,value=>{off();clearTimeout(timer);resolve(value)});
  });
  async function evaluate(fn,arg,frameId){
    const expression=typeof fn==="string"?fn:"("+fn+")("+JSON.stringify(arg)+")";
    const contextId=contexts.get(frameId);
    const exec=childSessions.get(frameId)||send;
    if(frameId && exec===send && !contextId)throw Error("frame detached");
    const {result,exceptionDetails}=await exec("Runtime.evaluate",{expression,contextId:exec===send?contextId:undefined,awaitPromise:true,returnByValue:true,userGesture:true});
    if(exceptionDetails)throw Error(exceptionDetails.exception?.description??exceptionDetails.text);
    return result.value;
  }
  let documentRevision = 0;
  const api=locators(evaluate,send,()=>timeout,undefined,()=>documentRevision);
  const page={
    ...api,...network(send,on,emit,listen,()=>timeout),
    evaluate,url:()=>url,waitForTimeout:delay,
    setDefaultTimeout(ms){timeout=ms},
    mainFrame:()=>page,frames:()=>[page,...frames.values()],isDetached:()=>!tabs.has(targetId),
    on(event,fn){listen(event,fn);return page},
    off(event,fn){events.get(event)?.delete(fn);return page},
    async goto(address,o={}){
      const event=o.waitUntil==="domcontentloaded"?"Page.domContentEventFired":"Page.loadEventFired";
      const loaded=wait(event,o.timeout??timeout);
      const result=await send("Page.navigate",{url:address});
      if(result.errorText)throw Error(result.errorText);
      if(result.loaderId && o.waitUntil!=="commit")await loaded;
    },
    title:()=>evaluate(()=>document.title),
    reload:async()=>{const ready=wait("Page.loadEventFired",timeout);await send("Page.reload");await ready},
    async goBack(){const h=await send("Page.getNavigationHistory");if(h.currentIndex)await send("Page.navigateToHistoryEntry",{entryId:h.entries[h.currentIndex-1].id})},
    async waitForURL(pattern,o={}){
      const deadline=Date.now()+(o.timeout??timeout);
      while(!(typeof pattern==="function"?pattern(new URL(url)):pattern instanceof RegExp?pattern.test(url):url===pattern)){
        if(Date.now()>deadline)throw Error("URL timeout");
        await delay(40);
      }
    },
    waitForSelector:(s,o)=>api.locator(s).waitFor(o),
    click:(s,o)=>api.locator(s).click(o),fill:(s,v,o)=>api.locator(s).fill(v,o),
    keyboard:{press:k=>pressKey(send,k),insertText:text=>send("Input.insertText",{text})},
    mouse:{move:(x,y)=>send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y}),async click(x,y){
      for(const type of ["mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
    }},
    async screenshot(o={}){
      const {data}=await send("Page.captureScreenshot",{format:o.type||"png",quality:o.quality,captureBeyondViewport:!!o.fullPage});
      return data;
    },
    async addInitScript(fn,arg){
      const source=typeof fn==="string"?fn:"("+fn+")("+JSON.stringify(arg)+")";
      await send("Page.addScriptToEvaluateOnNewDocument",{source});
    },
    async exposeBinding(name,fn){
      await send("Runtime.addBinding",{name});
      on("Runtime.bindingCalled",e=>{
        if(e.name!==name)return;
        const id=[...contexts].find(([,ctx])=>ctx===e.executionContextId)?.[0];
        fn({page,frame:frames.get(id)??page},...JSON.parse(e.payload));
      });
      function bind(key){
        const raw=globalThis[key];
        globalThis[key]=async(...args)=>raw(JSON.stringify(args));
      }
      await page.addInitScript(bind,name);
      await evaluate(bind,name);
    },
    context:()=>({
      newCDPSession:async()=>({send,detach:async()=>{}}),
      newPage:()=>launch(),pages:()=>[...tabs.values()].map(t=>t.page),
      cookies:async()=>(await rpc("Storage.getCookies")).cookies,
      addCookies:cookies=>rpc("Storage.setCookies",{cookies}),
      clearCookies:()=>rpc("Storage.clearCookies")
    }),
    async close(){if(tabs.delete(targetId))await rpc("Target.closeTarget",{targetId});sessions.delete(sessionId)}
  };
  tabs.set(targetId,{emit,page});
  on("Runtime.executionContextCreated",({context})=>{
    if(context.auxData?.isDefault)contexts.set(context.auxData.frameId,context.id);
  });
  on("Runtime.executionContextsCleared",()=>{contexts.clear();frames.clear()});
  on("Page.frameDetached",({frameId,reason})=>{
    if(reason!=="swap"||!childSessions.has(frameId))frames.delete(frameId);
    contexts.delete(frameId)
  });
  on("Target.attachedToTarget",async({sessionId:child,targetInfo:t})=>{
    const sender=(method,params)=>rpc(method,params,child);
    const id=t.targetId;
    childSessions.set(id,sender);
    sessions.set(child,(event,p)=>{
      if(event.startsWith("Network.")||event.startsWith("Fetch."))sessions.get(sessionId)?.(event,{...p,sender});
      if(event==="Page.frameNavigated")track({...p.frame,parentId:mainId});
    });
    try{
      await Promise.all([sender("Page.enable"),sender("Network.enable"),sender("Runtime.enable")]);
      if(page.hasRoutes())await sender("Fetch.enable",{patterns:[{urlPattern:"*"}]});
      const {frameTree}=await sender("Page.getFrameTree");
      track({...frameTree.frame,parentId:mainId});
    }finally{await sender("Runtime.runIfWaitingForDebugger")}
  });
  on("Target.detachedFromTarget",({sessionId:child,targetId:id})=>{
    sessions.delete(child);childSessions.delete(id);frames.delete(id)
  });
  on("Page.navigatedWithinDocument",e=>{if(e.frameId===mainId)url=e.url});
  function track(frame){
    if(!frame.parentId){documentRevision++;url=frame.url;mainId=frame.id;return}
    const id=frame.id;
    const run=(fn,arg)=>evaluate(fn,arg,id);
    async function offset(){
      const {backendNodeId}=await send("DOM.getFrameOwner",{frameId:id});
      const {model}=await send("DOM.getBoxModel",{backendNodeId});
      return {x:model.content[0],y:model.content[1]};
    }
    frames.set(id,{...locators(run,send,()=>timeout,offset),evaluate:run,url:()=>frame.url,isDetached:()=>!frames.has(id)});
  }
  on("Page.frameNavigated",({frame})=>track(frame));
  await Promise.all([rpc("Target.setDiscoverTargets",{discover:true}),...["Page","Runtime","Network"].map(domain=>send(domain+".enable"))]);
  await send("Target.setAutoAttach",{autoAttach:true,waitForDebuggerOnStart:true,flatten:true,filter:[{type:"iframe"}]});
  const {frameTree}=await send("Page.getFrameTree");
  track(frameTree.frame);
  for(const child of frameTree.childFrames||[])track(child.frame);
  if(closeAfter)cleanup.push(page);
  return page;
}
const cleanup=[];
let launchMode;
async function execute({code,profile,params,setup,capture,report,headless,closeAfter}) {
  if (setup) return await configure(setup);
  if (capture) return await capturePages(capture);
  launchMode=headless;
  const logs=[], start=Date.now();
  const log=level=>(...parts)=>{
    if(logs.length<200)logs.push({level,elapsedMs:Date.now()-start,message:parts.map(String).join(" ").slice(0,2000)});
  };
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  try {
    const run=new AsyncFunction("launch","params","profile","log","warn",code);
    const result=(await run(options=>launch({closeAfter,...options}),params,profile,log("info"),log("warn")))??null;
    const status=[false,"error","failed"].includes(result?.status)?"failed":result?.status==="warning"||logs.some(l=>l.level==="warn")?"warning":"success";
    return JSON.stringify(report?{status,durationMs:Date.now()-start,result,logs}:result);
  } finally {
    for (const page of cleanup) await page.close();
  }
}

// Hold a dedicated CDP connection for the lifetime of the profile. Emulation
// settings belong to the attached session and disappear on disconnection.
async function configure({context,entries,blockImages}) {
  const pendingPages=new Map();
  const configureTarget=async ({sessionId,targetInfo})=>{
    const send=(method,params)=>rpc(method,params,sessionId);
    try{
      if(targetInfo.type!=="page")return;
      const f=context;
      await send("Emulation.setDeviceMetricsOverride",{
        ...f.viewport,deviceScaleFactor:f.deviceScaleFactor,mobile:f.isMobile,
        screenWidth:f.screen?.width,screenHeight:f.screen?.height
      });
      await send("Emulation.setTouchEmulationEnabled",{enabled:f.hasTouch,maxTouchPoints:f.hasTouch?5:1});
      await send("Emulation.setTimezoneOverride",{timezoneId:f.timezoneId});
      await send("Emulation.setLocaleOverride",{locale:f.locale});
      await send("Emulation.setEmulatedMedia",{features:[
        {name:"prefers-color-scheme",value:f.colorScheme},
        {name:"prefers-reduced-motion",value:f.reducedMotion},
        {name:"forced-colors",value:f.forcedColors},
        {name:"prefers-contrast",value:f.contrast}
      ].filter(feature=>feature.value)});
      if(f.userAgent) await send("Emulation.setUserAgentOverride",{userAgent:f.userAgent,acceptLanguage:f.locale});
      if(f.geolocation) await send("Emulation.setGeolocationOverride",f.geolocation);
      if(blockImages || f.serviceWorkers==="block"){
        await send("Network.enable");
        await send("Network.setBypassServiceWorker",{bypass:true});
        if(blockImages)await send("Network.setBlockedURLs",{urls:["*.jpg*","*.jpeg*","*.png*","*.webp*","*.gif*","*.avif*","*.svg*"]});
      }
      return sessionId;
    } finally {await send("Runtime.runIfWaitingForDebugger");}
  };
  sessions.set(undefined,(event,params)=>{
    if(event==="Target.attachedToTarget")
      pendingPages.set(params.targetInfo.targetId,configureTarget(params));
    if(event==="Target.detachedFromTarget")pendingPages.delete(params.targetId);
  });
  if(context.permissions?.includes("geolocation"))
    await rpc("Browser.grantPermissions",{permissions:["geolocation"]});
  await rpc("Target.setAutoAttach",{autoAttach:true,waitForDebuggerOnStart:true,flatten:true,filter:[{type:"page"}]});
  const {targetInfos}=await rpc("Target.getTargets");
  let nativeAgent = "";
  const first=targetInfos.find(t=>t.type==="page");
  for(let i=0;i<Math.max(1,entries.length);i++){
    const {targetId}=i===0 && first ? first : await rpc("Target.createTarget",{url:"about:blank"});
    while(!pendingPages.has(targetId))await delay(10);
    const session=await pendingPages.get(targetId);
    if (i === 0) {
      const response = await rpc("Runtime.evaluate", {expression: "navigator.userAgent", returnByValue: true}, session);
      nativeAgent = response.result?.value || "";
    }
    if(entries[i])await rpc("Page.navigate",{url:entries[i]},session);
  }
  notifyReady(nativeAgent);
  await new Promise(()=>{});
}
async function capturePages({profileId,pageIndex,screenshot=true,type="jpeg",quality=80,fullPage}){
  const {targetInfos}=await rpc("Target.getTargets");
  const live=targetInfos.filter(t=>t.type==="page");
  if(pageIndex!==undefined && !live[pageIndex])throw Error("page-not-found");
  const pages=[];
  for(const [index,t] of live.entries()){
    if(pageIndex!==undefined && pageIndex!==index)continue;
    const item={index,url:t.url,title:t.title};
    if(screenshot){
      const {sessionId}=await rpc("Target.attachToTarget",{targetId:t.targetId,flatten:true});
      const opts={format:type,quality:type==="png"?undefined:quality,captureBeyondViewport:!!fullPage};
      if(fullPage){
        const {cssContentSize}=await rpc("Page.getLayoutMetrics",{},sessionId);
        opts.clip={...cssContentSize,scale:1};
      }
      item.mimeType="image/"+type;
      item.screenshot=(await rpc("Page.captureScreenshot",opts,sessionId)).data;
    }
    pages.push(item);
  }
  return JSON.stringify({id:profileId,open:true,totalPages:live.length,pages});
}
