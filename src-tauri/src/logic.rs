//! Pure validation and catalog functions shared with the UI. No user scripts run here.
use rquickjs::{CatchResultExt, Context, Function, Runtime};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use url::Url;

fn parse_url(raw: String) -> Option<String> {
    let url = Url::parse(&raw).ok()?;
    Some(json!({"href":url.as_str(),"origin":url.origin().ascii_serialization(),"hostname":url.host_str(),
       "username":url.username(),"password":url.password(),"protocol":format!("{}:",url.scheme()),
       "pathname":url.path(),"search":url.query(),"hash":url.fragment()}).to_string())
}

pub fn call(name: &'static str, args: Value) -> Result<Value, String> {
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    let deadline =
        Instant::now() + Duration::from_secs(if name == "fetchRemoteCatalog" { 60 } else { 3 });
    rt.set_interrupt_handler(Some(Box::new(move || Instant::now() > deadline)));
    let context = Context::full(&rt).map_err(|e| e.to_string())?;
    context.with(|ctx|{
        let setup=||->rquickjs::Result<()>{
            let global=ctx.globals();
            global.set("byteLength",Function::new(ctx.clone(),|s:String|s.len())?)?;
            global.set("sha256",Function::new(ctx.clone(),|s:String|format!("{:x}",Sha256::digest(s)))?)?;
            global.set("parseUrl",Function::new(ctx.clone(),parse_url)?)?;
            if name=="fetchRemoteCatalog" {global.set("readManifest",Function::new(ctx.clone(),crate::engines::read_manifest)?)?;}
            global.set("input",args.to_string())?;
            global.set("operation",name)?;
            ctx.eval::<(),_>(r#"class URL {
                constructor(s){const data=parseUrl(s); if(!data)throw Error("invalid-url");Object.assign(this, JSON.parse(data))}
                static canParse(s){return !!parseUrl(s)}
            }"#)?;
            ctx.eval::<(),_>(include_str!("../../target/logic.js"))
        };
        setup().catch(&ctx).map_err(|e|e.to_string())?;
        let promise:rquickjs::Promise=ctx.eval(r#"(async()=>{
            try {return JSON.stringify({value:await logic[operation](...JSON.parse(input))})}
            catch(e){return JSON.stringify({error:e.message})}
        })()"#).catch(&ctx).map_err(|e|e.to_string())?;
        let result:String=promise.finish().catch(&ctx).map_err(|e|e.to_string())?;
        let mut result:Value=serde_json::from_str(&result).map_err(|e|e.to_string())?;
        if let Some(err)=result["error"].as_str(){Err(err.into())}else{Ok(result["value"].take())}
    })
}
