use crate::{
    Backend, Response, Store, engines, logic, remote, scripts, sessions, store, tasks, updates,
};
use serde_json::{Value, json};
use tauri::State;
pub(crate) fn activity(store: &Store) -> Value {
    let states: serde_json::Map<_, _> = store
        .rows
        .keys()
        .map(|id| (id.clone(), store.tasks.status(store, id)))
        .collect();
    let agents: std::collections::BTreeMap<_, _> = store
        .sessions
        .iter()
        .filter(|(_, s)| !s.native_agent.is_empty())
        .map(|(id, s)| (id, &s.native_agent))
        .collect();
    json!({"states":states,"nativeAgents":agents,"active":store.sessions.keys().collect::<Vec<_>>(),"tasks":store.tasks.list(None,""),"remote":store.remote.view(false)})
}
pub(crate) fn snapshot(store: &Store) -> Value {
    let mut data = activity(store);
    data.as_object_mut().unwrap().extend(json!({"version":env!("CARGO_PKG_VERSION"),"projectUrl":"https://github.com/tmkook/veil",
        "engines":store.engines(),"scripts":scripts::list(store),"accelerator":store.accelerator(),"profileRevision":store.revision,
        "profiles":store.rows.values().collect::<Vec<_>>(),"schema":{"type":"object","title":"环境自检","additionalProperties":false,
        "properties":{"details":{"type":"boolean","title":"包含屏幕和硬件信息","default":true}}}}).as_object().unwrap().clone());
    data
}
pub(crate) fn route(store: &mut Store, method: &str, path: &str, data: Value) -> Response {
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    match (method, path) {
        ("GET", "/remote") => Ok(store.remote.view(false)),
        ("GET", "/remote/settings") => Ok(store.remote.view(true)),
        ("GET", "/api") => Ok(snapshot(store)),
        ("GET", "/active") => {
            let mut result = activity(store);
            if query != format!("profiles={}", store.revision) {
                result["profiles"] = json!(store.rows.values().collect::<Vec<_>>());
                result["profileRevision"] = json!(store.revision);
            }
            Ok(result)
        }
        ("POST", "/tasks/cancel") => {
            store
                .tasks
                .get(data["taskId"].as_str().unwrap_or(""), None, true)
        }
        ("GET", "/tasks") => Ok(store
            .tasks
            .list(None, query.strip_prefix("profileId=").unwrap_or(""))),
        ("POST", "/scripts") => scripts::edit(store, data),
        ("GET", "/engines") => Ok(store.engines()),

        ("POST", "/settings/download-accelerator") => {
            let accelerator = logic::call("parseAccelerator", json!([data["accelerator"]]))?;
            store::save(
                &store.root.join("download-accelerator"),
                accelerator
                    .as_str()
                    .ok_or("invalid-accelerator")?
                    .as_bytes(),
            )?;
            Ok(json!({"accelerator":accelerator}))
        }
        ("POST", p) if p == "/create" || store.rows.contains_key(p.trim_start_matches('/')) => {
            let id = p.trim_start_matches('/');
            match data["action"].as_str() {
                Some("save") => {
                    let saved = store.upsert(id, data)?;
                    let mut result = snapshot(store);
                    if id == "create" {
                        result["created"] = json!(saved)
                    }
                    Ok(result)
                }
                Some("delete") => {
                    store.remove(id)?;
                    Ok(snapshot(store))
                }
                _ => Err("unknown-action".into()),
            }
        }
        _ => Err("unknown-route".into()),
    }
}
#[tauri::command]
pub(crate) async fn request(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    method: String,
    path: String,
    data: Value,
) -> Result<Value, String> {
    if path.starts_with("/updates/") {
        return Ok(match updates::request(app, &method, &path, data).await {
            Ok(data) => json!({"status":200,"data":data}),
            Err(_) => json!({"status":400,"data":{"error":"update-failed"}}),
        });
    }
    let state = state.inner().clone();
    let response = tauri::async_runtime::spawn_blocking(move || {
        if method == "POST" && data["action"] == "inspect" {
            let report = tasks::submit(
                &state,
                path.trim_start_matches('/'),
                "inspect",
                data,
                None,
                false,
            )?;
            return Ok(json!({"report":report}));
        }
        if method == "POST" && path == "/remote" {
            return remote::update(&state, data);
        }
        if method == "POST" && path == "/import-script" {
            return scripts::import(&state, data);
        }
        if method == "POST" && path == "/scripts" && data["action"] == "run" {
            let report = tasks::submit(
                &state,
                data["profileId"].as_str().ok_or("script-target")?,
                "script.run",
                data.clone(),
                None,
                false,
            )?;
            let db = state.0.lock().map_err(|_| "state")?;
            let mut result = activity(&db);
            result["report"] = report;
            return Ok(result);
        }
        if method == "POST" && path == "/engines/check" {
            return engines::check(&state, data);
        }
        if method == "POST" && path == "/engines" {
            return engines::manage(&state, data);
        }
        if method == "POST" && path == "/close-all" {
            return sessions::close_all(&state);
        }
        if method == "POST" && matches!(data["action"].as_str(), Some("open" | "close")) {
            let id = path.trim_start_matches('/');
            tasks::submit(
                &state,
                id,
                data["action"].as_str().unwrap(),
                json!({}),
                None,
                false,
            )?;
            let store = state.0.lock().map_err(|_| "state")?;
            return Ok(snapshot(&store));
        }
        let mut inner = state.0.lock().map_err(|_| "state-unavailable")?;
        inner.reap();
        route(&mut inner, &method, &path, data)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(match response {
        Ok(data) => json!({"status":200,"data":data}),
        Err(error) => json!({"status":400,"data":{"error":error}}),
    })
}
