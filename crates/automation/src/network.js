function network(send,on,emit,listen,timeout){
  const requests=new Map(),responses=new Map(),routes=[];
  let capture;
  const matches=(item,pattern)=>typeof pattern==="function"?pattern(item):pattern instanceof RegExp?pattern.test(item.url()):pattern==="**/*"||item.url()===pattern;
  const waitFor=(event,pattern,opts={})=>new Promise((resolve,reject)=>{
    const finish=(fn,value)=>{clearTimeout(timer);off();fn(value)};
    const timer=setTimeout(()=>finish(reject,Error(event+" timeout")),opts.timeout??timeout());
    const off=listen(event,async item=>{
      try{if(await matches(item,pattern))finish(resolve,item)}catch(e){finish(reject,e)}
    });
  });
  function request(r,type){return {url:()=>r.url,method:()=>r.method,headers:()=>r.headers,postData:()=>r.postData??null,resourceType:()=>type.toLowerCase()}}
  on("Network.requestWillBeSent",p=>{
    const req=request(p.request,p.type||"other");
    requests.set(p.requestId,req);
    emit("request",req);
  });
  on("Network.responseReceived",p=>{
    const r=p.response,id=p.requestId,req=requests.get(id);
    if(!req)return;
    let done,body;
    const finished=new Promise(resolve=>{done=resolve});
    responses.set(id,done);
    const text=()=>body??=finished.then(async()=>{
      const result=await (p.sender||send)("Network.getResponseBody",{requestId:id});
      return result.base64Encoded?decode64(result.body):result.body;
    });
    const response={request:()=>req,url:()=>r.url,status:()=>r.status,ok:()=>r.status>=200&&r.status<300,headers:()=>r.headers,text,json:async()=>JSON.parse(await text())};
    emit("response",response);
    const c=capture;
    if(c && c.packets.length+c.jobs.size<c.limit && accepts(response,c.options)){
      const job=serialize(response,c.options).then(packet=>c.packets.push(packet)).finally(()=>c.jobs.delete(job));
      c.jobs.add(job);
    }
  });
  for(const event of ["Network.loadingFinished","Network.loadingFailed"])on(event,p=>{
    responses.get(p.requestId)?.();
    responses.delete(p.requestId);
    requests.delete(p.requestId);
  });
  function accepts(res,o){
    const req=res.request(),types=o.resourceTypes;
    return (!o.url||res.url().includes(o.url))&&(!o.method||req.method()===o.method.toUpperCase())&&(!o.status||o.status===res.status())&&(!Array.isArray(types)||types.includes(req.resourceType()));
  }
  async function serialize(res,o){
    const req=res.request();
    const body=o.includeBody===false?null:await res.text().then(text=>text.slice(0,Math.min(o.maxBodyBytes||65536,262144))).catch(()=>null);
    let json;
    if(body)try{json=JSON.parse(body)}catch{}
    return {url:res.url(),method:req.method(),status:res.status(),resourceType:req.resourceType(),requestHeaders:req.headers(),postData:req.postData(),responseHeaders:res.headers(),body,json,timestamp:Date.now()};
  }
  on("Fetch.requestPaused",async p=>{
    const sender=p.sender||send;
    const req=request(p.request,p.resourceType),requestId=p.requestId;
    const route={
      request:()=>req,
      abort:()=>sender("Fetch.failRequest",{requestId,errorReason:"Failed"}),
      continue:()=>sender("Fetch.continueRequest",{requestId}),
      fulfill:({body,json,status=200,contentType,headers={}})=>sender("Fetch.fulfillRequest",{
        requestId,responseCode:status,body:encode64(json!==undefined?JSON.stringify(json):body??""),
        responseHeaders:Object.entries({"content-type":contentType||(json!==undefined?"application/json":"text/plain"),...headers}).map(([name,value])=>({name,value}))
      })
    };
    const hit=routes.find(([pattern])=>matches(req,pattern));
    try{await (hit?hit[1](route):route.continue())}catch{await route.abort().catch(()=>{})}
  });
  return {
    hasRoutes:()=>routes.length>0,
    async route(pattern,fn){routes.unshift([pattern,fn]);if(routes.length===1)await send("Fetch.enable",{patterns:[{urlPattern:"*"}]})},
    waitForResponse:(pattern,o)=>waitFor("response",pattern,o),
    waitForRequest:(pattern,o)=>waitFor("request",pattern,o),
    async startCapture(options={}){capture={packets:[],jobs:new Set(),options,limit:Math.min(options.maxEntries||100,500)};return {capturing:true}},
    async getCaptured(o={}){
      const c=capture;if(!c)return [];
      await Promise.allSettled([...c.jobs]);
      const result=c.packets.filter(item=>(!o.url||item.url.includes(o.url))&&(!o.method||o.method.toUpperCase()===item.method)&&(!o.status||o.status===item.status));
      if(o.clear)c.packets.length=0;
      return result;
    },
    async stopCapture(){const c=capture;capture=null;if(!c)return [];await Promise.allSettled([...c.jobs]);return c.packets},
    async clearCaptured(){await this.getCaptured({clear:true})},
    async waitForCapturedResponse(pattern,o={}){return serialize(await this.waitForResponse(res=>accepts(res,{...o,url:pattern}),o),o)}
  };
}
