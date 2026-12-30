use crate::{Backend, Response, Store, logic, tasks};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
pub const CAPABILITIES: &[&str] = &[
    "hello",
    "template.list",
    "tag.list",
    "profile.list",
    "profile.get",
    "profile.create",
    "profile.update",
    "profile.remove",
    "profile.open",
    "profile.close",
    "profile.pages",
    "script.list",
    "script.schema",
    "script.run",
    "task.submit",
    "task.get",
    "task.list",
    "task.cancel",
];
fn fields(cmd: &Value, names: &[&str]) -> Result<(), String> {
    if cmd.as_object().is_none_or(|m| {
        m.keys()
            .any(|k| !matches!(k.as_str(), "op" | "requestId") && !names.contains(&k.as_str()))
    }) {
        return Err("invalid_request".into());
    }
    Ok(())
}
fn summary(store: &Store, id: &str) -> Response {
    let p = store.rows.get(id).ok_or("profile_not_found")?;
    let mut result = store.tasks.status(store, id);
    for k in ["id", "name", "tag", "device", "modelId"] {
        result[k] = p[k].clone();
    }
    result["open"] = json!(store.sessions.contains_key(id));
    Ok(result)
}
pub fn error(code: &str) -> Value {
    let code = if code
        .bytes()
        .all(|c| c.is_ascii_lowercase() || c == b'_' || c == b'-')
    {
        code.replace('-', "_")
    } else {
        "execution_failed".to_owned()
    };
    json!({"code":code,"message":code,"retryable":matches!(code.as_str(),"busy"|"queue_full"|"queue_timeout"|"engine_busy")})
}
pub fn view(mut task: Value) -> Value {
    if let Some(e) = task["error"].as_str() {
        task["error"] = error(e)
    }
    if let Some("open" | "close") = task["op"].as_str() {
        task["op"] = json!(format!("profile.{}", task["op"].as_str().unwrap()))
    }
    task
}
pub fn dispatch(state: &Backend, owner: Uuid, cmd: &Value) -> Response {
    let op = cmd["op"].as_str().ok_or("invalid_request")?;
    for key in [
        "profileId",
        "tag",
        "name",
        "scriptId",
        "taskId",
        "taskOp",
        "templateId",
        "hash",
    ] {
        if cmd.get(key).is_some_and(|v| !v.is_string()) {
            return Err("invalid_request".into());
        }
    }
    if cmd
        .get("waitMs")
        .is_some_and(|v| op != "task.get" || v.as_u64().is_none_or(|n| n > 30000))
    {
        return Err("invalid_request".into());
    }
    let id = cmd["profileId"].as_str().unwrap_or_default();
    let mut db = state.0.lock().map_err(|_| "busy")?;
    if db.remote.owner != owner {
        return Err("unauthorized".into());
    }
    db.reap();
    match op{
        "hello"=>Ok(json!({"protocolVersion":"1.4","capabilities":CAPABILITIES})),
        "template.list"=>{
            let mut list=logic::call("templates",json!([]))?;
            if let Some(device)=cmd.get("device"){
                list.as_array_mut().unwrap().retain(|v|v["device"]==*device);
                if list.as_array().unwrap().is_empty(){return Err("invalid_request".into())}
            }
            Ok(list)
        }
        "tag.list"=>Ok(json!(db.rows.values().filter_map(|p|p["tag"].as_str()).filter(|s|!s.is_empty()).collect::<BTreeSet<_>>())),
        "profile.list"=>Ok(Value::Array(db.rows.iter().filter(|(_,p)|cmd.get("tag").is_none_or(|tag|*tag==p["tag"])).map(|(id,_)|summary(&db,id)).collect::<Result<Vec<_>,_>>()?)),
        "profile.get"=>summary(&db,id),
        "profile.create"|"profile.update"|"profile.remove"=>{
            for k in ["name","tag","note","proxy","entry","engine"]{
                if let Some(v)=cmd.get(k){
                    let text=v.as_str().ok_or("invalid_request")?.trim();
                    if (k=="name" && text.is_empty())|| (matches!(k,"name"|"tag")&&text.encode_utf16().count()>64)||(k=="note"&&text.encode_utf16().count()>160){return Err("invalid_request".into())}
                }
            }
            if op=="profile.create"{
                fields(cmd,&["templateId","name","tag","note","proxy","engine","entry","blockImages","seed"])?;
                let template=cmd["templateId"].as_str().filter(|s|!s.is_empty()).ok_or("invalid_request")?;
                let mut form=logic::call("preset",json!([template]))?;
                for k in ["name","tag","note","proxy","engine","entry"]{if let Some(v)=cmd.get(k){form[k]=v.clone()}}
                if let Some(v)=cmd.get("blockImages"){form["blockImages"]=json!(if v.as_bool().ok_or("invalid_request")?{"1"}else{""})}
                if let Some(v)=cmd.get("seed"){form["seed"]=json!(v.as_u64().ok_or("invalid_request")?.to_string())}
                let id=db.upsert("create",form).map_err(|_|"invalid_request")?;
                return summary(&db,&id)
            }
            if id.is_empty(){return Err("invalid_request".into())}
            if db.busy(id)||db.tasks.busy(id){return Err("profile_busy".into())}
            let mut p=db.rows.get(id).ok_or("profile_not_found")?.clone();
            if op=="profile.remove"{
                fields(cmd,&["profileId"])?;
                db.remove(id)?;
                return Ok(json!({"id":id,"removed":true}))
            }
            fields(cmd,&["profileId","name","tag"])?;
            if cmd.get("name").is_none()&&cmd.get("tag").is_none(){return Err("invalid_request".into())}
            for k in ["name","tag"]{if let Some(v)=cmd[k].as_str(){p[k]=json!(v.trim())}}
            db.write_row(id,p)?;
            summary(&db,id)
        }
        "profile.pages"=>{
            fields(cmd,&["profileId","pageIndex","screenshot","type","quality","fullPage"])?;
            if id.is_empty()||cmd.get("pageIndex").is_some_and(|v|!v.is_u64())||cmd.get("type").is_some_and(|v|v!="png"&&v!="jpeg")||cmd.get("quality").is_some_and(|v|cmd["type"]=="png"||v.as_u64().is_none_or(|n|!(1..=100).contains(&n)))||["screenshot","fullPage"].iter().any(|k|cmd.get(k).is_some_and(|v|!v.is_boolean())){return Err("invalid_request".into())}
            if !db.rows.contains_key(id){return Err("profile_not_found".into())}
            let Some(session)=db.sessions.get(id) else{
                if cmd.get("pageIndex").is_some(){return Err("page_not_found".into())}
                return Ok(json!({"id":id,"open":false,"totalPages":0,"pages":[]}))
            };
            let conn=session.browser.connection();
            drop(db);
            conn.evaluate(json!({"capture":cmd}),Duration::from_secs(20),None).map_err(|e|if e.contains("page-not-found"){"page_not_found".into()}else{"screenshot_failed".into()})
        }
        "script.list"=>Ok(Value::Array(db.scripts.iter().map(|s|json!({"id":s["id"],"hash":s["hash"],"meta":s["meta"],"approved":s["approvedHash"]==s["hash"]})).collect())),
        "script.schema"=>crate::scripts::list(&db).as_array().unwrap().iter().find(|s|s["id"]==cmd["scriptId"]).cloned().ok_or("script_not_found".into()),
        "task.list"=>Ok(Value::Array(db.tasks.list(Some(owner),id).as_array().unwrap().iter().cloned().map(view).collect())),
        "task.get"|"task.cancel"=>{
            drop(db);
            let until=Instant::now()+Duration::from_millis(cmd["waitMs"].as_u64().unwrap_or(0));
            loop{
                let task=state.0.lock().map_err(|_|"busy")?.tasks.get(cmd["taskId"].as_str().unwrap_or_default(),Some(owner),op=="task.cancel")?;
                if !matches!(task["status"].as_str(),Some("queued"|"running"))||Instant::now()>=until{return Ok(view(task))}
                thread::sleep(Duration::from_millis(20))
            }
        }
        "task.submit"|"profile.open"|"profile.close"|"script.run"=>{
            let background=op=="task.submit";
            let action=match if background{cmd["taskOp"].as_str().unwrap_or_default()}else{op}{
                "profile.open"=>"open","profile.close"=>"close","script.run"=>"script.run",_=>return Err("unsupported_op".into())
            };
            if id.is_empty(){return Err("invalid_request".into())}
            drop(db);
            let result=tasks::submit(state,id,action,cmd.clone(),Some(owner),background)?;
            Ok(if background{view(result)}else{result})
        }
        _=>Err("unsupported_op".into())
    }
}
