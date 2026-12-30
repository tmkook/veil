use crate::{
    Backend, Response, Store, engines, logic, sessions,
    store::{read, save},
};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
use veil_automation::Connection;

pub fn load(root: &Path) -> Result<Vec<Value>, String> {
    let file = root.join("scripts.json");
    if !file.exists() {
        return Ok(vec![]);
    }
    let mut scripts = vec![];
    for item in read(&file)?.as_array().ok_or("script-metadata")? {
        let mut fresh = parse(item)?;
        if fresh["hash"] != item["hash"] || fresh["meta"]["uuid"] != item["id"] {
            return Err("script-changed".into());
        }
        fresh["id"] = item["id"].clone();
        fresh["approvedHash"] = item["approvedHash"].clone();
        scripts.push(fresh);
    }
    Ok(scripts)
}
pub fn list(store: &Store) -> Value {
    Value::Array(store.scripts.iter().map(|s|json!({"approved":s["approvedHash"]==s["hash"],"id":s["id"],"hash":s["hash"],"fields":s["fields"],"meta":s["meta"],"schema":s["schema"]})).collect())
}
fn parse(body: &Value) -> Response {
    let code = body["code"].as_str().ok_or("script-source")?;
    let source = body["source"].as_str().ok_or("script-source")?;
    if code.len() > 512 * 1024 || source.len() > 4096 {
        return Err("script-size".into());
    }
    logic::call("parseScript", json!([source, code]))
}
pub fn import(state: &Backend, mut data: Value) -> Response {
    let source = data["source"].as_str().ok_or("script-source")?;
    if source.starts_with("file:") && source.ends_with(".js") {
        return parse(&data);
    }
    let mut code = String::new();
    let path = Path::new(source);
    if path.is_absolute() && source.ends_with(".js") {
        std::fs::File::open(path)
            .map_err(|_| "script-source")?
            .take(524289)
            .read_to_string(&mut code)
            .map_err(|_| "script-source")?;
    } else {
        let prefix = state.0.lock().map_err(|_| "state")?.accelerator();
        let url = logic::call("githubDownloadUrl", json!([source, prefix]))?;
        let response = engines::download(url.as_str().ok_or("script-source")?, false)?
            .timeout(Duration::from_secs(20))
            .send()
            .map_err(|_| "script-source")?;
        if !response.status().is_success() {
            return Err("script-source".into());
        }
        response
            .take(524289)
            .read_to_string(&mut code)
            .map_err(|_| "script-source")?;
    }
    data["code"] = json!(code);
    parse(&data)
}
pub fn get(store: &Store, data: &Value) -> Response {
    let item = store
        .scripts
        .iter()
        .find(|s| s["id"] == data["id"])
        .ok_or("script-missing")?;
    if item["hash"] != data["hash"] {
        return Err("script-changed".into());
    }
    Ok(item.clone())
}
pub fn edit(store: &mut Store, data: Value) -> Response {
    let mut next = store.scripts.clone();
    let mut id = data["id"].clone();
    match data["action"].as_str() {
        Some("read") => return get(store, &data),
        Some("remove") => {
            get(store, &data)?;
            next.retain(|s| s["id"] != id);
        }
        Some("save") => {
            if data["approveNative"] != true {
                return Err("script-approval-required".into());
            }
            let mut item = parse(&data)?;
            if id.is_string() {
                get(store, &data)?;
                if item["meta"]["uuid"] != id {
                    return Err("script-metadata".into());
                }
                next.retain(|s| s["id"] != id);
            }
            id = item["meta"]["uuid"].clone();
            let name = |s: &Value| {
                s["meta"]["name"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_lowercase()
            };
            if next.iter().any(|s| s["id"] == id || name(s) == name(&item)) {
                return Err("script-duplicate".into());
            }
            item["id"] = id.clone();
            item["approvedHash"] = item["hash"].clone();
            next.push(item);
        }
        _ => return Err("script-target".into()),
    }
    save(
        &store.root.join("scripts.json"),
        &serde_json::to_vec(&next).map_err(|e| e.to_string())?,
    )?;
    store.scripts = next;
    Ok(json!({"scripts":list(store),"id":id}))
}
pub fn worker() {
    let run = || -> Response {
        let mut line = String::new();
        std::io::stdin()
            .read_line(&mut line)
            .map_err(|_| "script-failed")?;
        let input: Value = serde_json::from_str(&line).map_err(|_| "script-failed")?;
        let timeout = input["timeoutMs"]
            .as_u64()
            .unwrap_or(30000)
            .clamp(1000, 120000);
        let result = Connection::worker(input, Duration::from_millis(timeout))?;
        if result["result"].to_string().len() > 262144 {
            return Err("script-result-size".into());
        }
        Ok(result)
    };
    println!(
        "{}",
        match run() {
            Ok(report) => json!({"report":report}),
            Err(error) => json!({"error":error}),
        }
    )
}
struct Worker(Child);
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
pub fn run(state: &Backend, data: &Value, remote: bool, cancel: &AtomicBool) -> Response {
    let id = data["profileId"].as_str().ok_or("script-target")?;
    let (item, profile) = {
        let mut db = state.0.lock().map_err(|_| "state")?;
        db.reap();
        if data["headless"] == true && db.sessions.get(id).is_some_and(|s| !s.headless) {
            return Err("script-headless-active".into());
        }
        (
            get(&db, data)?,
            db.rows.get(id).ok_or("script-target")?.clone(),
        )
    };
    if item["hash"] != item["approvedHash"] {
        return Err("script-approval-required".into());
    }
    let params = logic::call(
        "normalizeScriptParams",
        json!([
            item["fields"],
            data.get("params").cloned().unwrap_or(json!({})),
            !remote
        ]),
    )?;
    let input = json!({"code":item["code"],"profile":{"name":profile["name"],"id":id,"device":profile["device"]},"params":params,
        "headless":data["headless"]==true,"closeAfter":data["closeAfter"]==true,"timeoutMs":item["meta"]["timeoutMs"],"report":true});
    let timeout = Duration::from_millis(item["meta"]["timeoutMs"].as_u64().unwrap_or(30000) + 100);
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    #[cfg(test)]
    let exe = exe
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(if cfg!(windows) { "veil.exe" } else { "veil" });
    let mut child = Worker(
        Command::new(exe)
            .arg("--script-worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?,
    );
    let mut stdin = child.0.stdin.take().unwrap();
    let stdout = child.0.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let start = Instant::now();
    writeln!(stdin, "{input}").map_err(|_| "script-failed")?;
    let mut owned = false;
    let mut close_after = false;
    let result = (|| -> Response {
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            if start.elapsed() > timeout {
                return Err("script-timeout".into());
            }
            let msg = match rx.recv_timeout(Duration::from_millis(25)) {
                Ok(line) => serde_json::from_str::<Value>(&line).map_err(|_| "script-failed")?,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                _ => return Err("script-failed".into()),
            };
            if msg["launch"] == true {
                let headless = msg["headless"] == true || data["headless"] == true;
                let (conn, new) = sessions::open(state, id, headless, true)?;
                owned = new;
                close_after = headless || msg["closeAfter"] == true;
                writeln!(stdin, "{}", conn.endpoint()).map_err(|_| "script-failed")?;
            } else if let Some(err) = msg["error"].as_str() {
                return Err(if err.starts_with("script-") {
                    err.into()
                } else {
                    "script-failed".into()
                });
            } else {
                let mut report = msg["report"].clone();
                if !report.is_object() {
                    return Err("script-failed".into());
                }
                report["hash"] = item["hash"].clone();
                report["meta"] = item["meta"].clone();
                report["source"] = item["meta"]["name"].clone();
                report["executedAt"] = json!(
                    time::OffsetDateTime::now_utc()
                        .format(&time::format_description::well_known::Rfc3339)
                        .unwrap()
                );
                return Ok(json!({"script":report}));
            }
        }
    })();
    drop(child);
    if owned && (close_after || result.is_err()) {
        sessions::close(state, id)?;
    }
    result
}
