use super::*;
use crate::ipc::{activity, route, snapshot};
use std::{env, fs, path::PathBuf};
use uuid::Uuid;
struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        Self(env::temp_dir().join(format!("veil-store-{}", Uuid::new_v4())))
    }
    fn load(&self) -> Store {
        Store::load(self.0.clone()).unwrap()
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn form() -> Value {
    let mut form = logic::call("preset", json!(["ip13"])).unwrap();
    form["action"] = json!("save");
    form["seed"] = json!("12345");
    form["note"] = json!("测试");
    form["proxy"] = json!("socks5://localhost:1080");
    form["entry"] = json!("https://example.org\nhttps://example.com/test");
    form
}
#[test]
fn profile_lifecycle() {
    let root = Scratch::new();
    let mut store = root.load();
    let mut draft = form();
    let result = route(&mut store, "POST", "/create", draft.clone()).unwrap();
    let id = result["created"].as_str().unwrap();
    assert_eq!(store.rows[id]["fingerprint"]["isMobile"], true);
    assert_eq!(store.rows[id]["entries"][1], "https://example.com/test");
    assert_eq!(store.rows[id]["proxy"], "socks5://localhost:1080");
    assert_eq!(store.rows[id]["note"], "测试");
    assert_eq!(
        store.upsert("create", draft.clone()).unwrap_err(),
        "seed-used"
    );
    draft["name"] = json!("更新窗口");
    let path = format!("/{id}");
    route(&mut store, "POST", &path, draft).unwrap();
    let mut reopened = root.load();
    assert_eq!(reopened.rows[id]["name"], "更新窗口");
    assert_eq!(reopened.rows[id]["seed"], 12345);
    assert_eq!(reopened.rows, store.rows);
    fs::create_dir(root.0.join(id)).unwrap();
    route(&mut reopened, "POST", &path, json!({"action":"delete"})).unwrap();
    assert!(!root.0.join(id).exists());
    assert!(root.load().rows.is_empty());
    assert!(reopened.remove("../").is_err());
}
#[test]
fn invalid_profile_is_not_saved() {
    let root = Scratch::new();
    let mut store = root.load();
    for (key, text, error) in [
        ("entry", "file:///local", "entry-1"),
        ("proxy", "socks5://user:pass@localhost:123", "proxy-invalid"),
        ("seed", "9999", "seed-invalid"),
        ("engine", "foo", "engine-missing"),
    ] {
        let mut draft = form();
        draft[key] = json!(text);
        assert_eq!(store.upsert("create", draft).unwrap_err(), error);
    }
    assert!(root.load().rows.is_empty());
}
#[test]
fn templates_and_engine_catalog() {
    let root = Scratch::new();
    let store = root.load();
    assert!(store.vendors.iter().any(|v| v["id"] == "cloakbrowser"));
    let cases = logic::call("templates", json!([])).unwrap();
    let items = cases.as_array().unwrap();
    assert!(items.len() > 10);
    for item in items {
        let id = &item["id"];
        let preset = logic::call("preset", json!([id])).unwrap();
        assert_eq!(preset["modelId"], *id);
        assert_eq!(preset["device"], item["device"]);
    }
}

fn serve(bytes: Vec<u8>) -> String {
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        let (mut conn, _) = listener.accept().unwrap();
        let mut buf = [0; 4096];
        conn.read_exact(&mut buf[..3]).unwrap();
        let _ = conn.read(&mut buf);
        write!(
            conn,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        )
        .unwrap();
        conn.write_all(&bytes).unwrap();
    });
    format!("http://{address}/test")
}
#[test]
fn engine_install_update_and_rollback() {
    use sha2::{Digest, Sha256};
    let root = Scratch::new();
    let mut db = root.load();
    let id = "cloakbrowser";
    let spec = db.vendors.iter_mut().find(|v| v["id"] == id).unwrap();
    let binary = spec["file"].as_str().unwrap().to_string();
    let stage = root.0.join("mock");
    let pkg = root.0.join("test.tar.gz");
    fs::create_dir_all(stage.join(&binary).parent().unwrap()).unwrap();
    let state = Backend(Arc::new(Mutex::new(db)));
    for (step, version) in ["201.0.1", "202.0.2", "203.0.3"].into_iter().enumerate() {
        fs::write(stage.join(&binary), version).unwrap();
        assert!(
            std::process::Command::new("tar")
                .arg("-czf")
                .arg(&pkg)
                .arg("-C")
                .arg(&stage)
                .arg(".")
                .status()
                .unwrap()
                .success()
        );
        let bytes = fs::read(&pkg).unwrap();
        let hash = if step == 2 {
            "0".repeat(64)
        } else {
            format!("{:x}", Sha256::digest(&bytes))
        };
        let manifest = json!({"engines":{(id):{"version":version,"url":serve(bytes),"format":"tar.gz","digest":hash}}});
        let url = serve(manifest.to_string().into_bytes());
        engines::check(&state, json!({"manifestUrl":url})).unwrap();
        engines::manage(
            &state,
            json!({"action":if step==0{"install"}else{"update"},"id":id}),
        )
        .unwrap();
        for _ in 0..200 {
            let job = state.0.lock().unwrap().engines()["job"].clone();
            if job.is_null() || job["error"] == true {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(25))
        }
        let list = state.0.lock().unwrap().engines();
        if step == 2 {
            assert_eq!(list["job"]["message"], "engine-digest")
        } else {
            assert_eq!(list["job"], Value::Null)
        }
        let expected = if step == 2 { "202.0.2" } else { version };
        assert_eq!(
            fs::read_to_string(root.0.join("engines").join(id).join(&binary)).unwrap(),
            expected
        );
        if step == 0 {
            engines::manage(&state, json!({"id":id,"action":"default"})).unwrap();
        }
    }
    assert!(engines::manage(&state, json!({"id":id,"action":"uninstall"})).is_err());
    let other = state
        .0
        .lock()
        .unwrap()
        .vendors
        .iter()
        .find(|v| v["id"] != id)
        .unwrap()
        .clone();
    let other_path = root
        .0
        .join("engines")
        .join(other["id"].as_str().unwrap())
        .join(other["file"].as_str().unwrap());
    fs::create_dir_all(other_path.parent().unwrap()).unwrap();
    fs::write(other_path, "mock").unwrap();
    engines::manage(&state, json!({"id":other["id"],"action":"default"})).unwrap();
    engines::manage(&state, json!({"id":id,"action":"uninstall"})).unwrap();
    assert!(!root.0.join("engines").join(id).exists());
}
#[test]
fn download_urls() {
    let addr = "https://github.com/test/test/releases/download/v1/demo.zip";
    let prefix = "https://ghproxy.net/";
    assert_eq!(
        logic::call("githubDownloadUrl", json!([addr, prefix])).unwrap(),
        format!("{prefix}{addr}")
    );
    for direct in [
        format!("{addr}?key=token"),
        "https://example.org/file".into(),
    ] {
        assert_eq!(
            logic::call("githubDownloadUrl", json!([direct, prefix])).unwrap(),
            direct
        );
    }
}

#[test]
#[ignore = "requires VEIL_ENGINE"]
fn persistent_browser() {
    let root = Scratch::new();
    let mut db = root.load();
    let mut draft = form();
    draft["proxy"] = json!("");
    draft["entry"] = json!("");
    draft["engine"] = json!("cloakbrowser");
    draft["userAgent"] = json!("");
    let id = db.upsert("create", draft).unwrap();
    let spec = db
        .vendors
        .iter()
        .find(|v| v["id"] == "cloakbrowser")
        .unwrap();
    let exe = root
        .0
        .join("engines/cloakbrowser")
        .join(spec["file"].as_str().unwrap());
    fs::create_dir_all(exe.parent().unwrap()).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(env::var_os("VEIL_ENGINE").unwrap(), &exe).unwrap();
    #[cfg(windows)]
    std::os::windows::fs::symlink_file(env::var_os("VEIL_ENGINE").unwrap(), &exe).unwrap();
    let state = Backend(Arc::new(Mutex::new(db)));
    let (conn, new) = sessions::open(&state, &id, false, false).unwrap();
    assert!(new);
    {
        let db = state.0.lock().unwrap();
        if db.rows[&id]["fingerprint"]["userAgent"]
            .as_str()
            .unwrap_or_default()
            .is_empty()
        {
            assert!(
                activity(&db)["nativeAgents"][&id]
                    .as_str()
                    .is_some_and(|s| !s.is_empty())
            );
        }
    }
    let inspect = crate::diagnostics::inspect(&state, &id, true).unwrap();
    assert!(inspect["values"]["viewport"].is_array());
    assert!(inspect["differences"].is_array());
    let owner = state.0.lock().unwrap().remote.owner;
    let capture = remote::protocol::dispatch(
        &state,
        owner,
        &json!({"op":"profile.pages","profileId":id,"type":"png","pageIndex":0}),
    )
    .unwrap();
    assert!(
        capture["pages"][0]["screenshot"]
            .as_str()
            .unwrap()
            .starts_with("iVBOR")
    );
    assert!(matches!(sessions::open(&state,&id,true,true),Err(e) if e=="script-headless-active"));
    assert!(!sessions::open(&state, &id, false, true).unwrap().1);
    assert!(state.0.lock().unwrap().remove(&id).is_err());
    let page=conn.run(r#"const p=await launch({closeAfter:true});await p.goto("data:text/html,<meta name='viewport' content='width=device-width'>");return p.evaluate(()=>[screen.width,Intl.DateTimeFormat().resolvedOptions().timeZone]);"#,json!({}),json!({}),std::time::Duration::from_secs(8)).unwrap();
    assert_eq!(page[0], draft_width(&state, &id));
    assert_eq!(page[1], "Asia/Shanghai");
    sessions::close(&state, &id).unwrap();
    assert!(!state.0.lock().unwrap().busy(&id));
    assert!(root.0.join(&id).join("Default").is_dir());
    assert!(root.load().rows[&id]["lastUsedAt"].is_string());
    sessions::open(&state, &id, true, true).unwrap();
    sessions::close_all(&state).unwrap();
    let code = "// @uuid test-chromium\n// @author Veil\n// @name Chromium\n// @version 1.0.0\nconst p=await launch({headless:true,closeAfter:true}); await p.goto('data:text/html,<title>worker</title>');return p.evaluate(()=>document.title);";
    let saved = scripts::edit(
        &mut state.0.lock().unwrap(),
        json!({"action":"save","source":"file:chromium.js","code":code,"approveNative":true}),
    )
    .unwrap();
    let data = json!({"id":saved["id"],"hash":saved["scripts"][0]["hash"],"profileId":id});
    let result = scripts::run(&state, &data, false, &Default::default()).unwrap();
    assert_eq!(result["script"]["result"], "worker");
    assert!(!state.0.lock().unwrap().busy(&id));
}
fn draft_width(state: &Backend, id: &str) -> Value {
    state.0.lock().unwrap().rows[id]["fingerprint"]["screen"]["width"].clone()
}

#[test]
#[ignore = "requires the built desktop executable"]
fn script_worker() {
    let root = Scratch::new();
    let mut db = root.load();
    let profile = db.upsert("create", form()).unwrap();
    let mut script = json!({"action":"save","source":"file:demo.js","code":r#"// @uuid test-worker
// @name 测试脚本
// @version 1.0.0
// @author Veil
// @inputs {"age":{"title":"年龄","type":"integer","required":true}}
log("start"); return {name:profile.name, age:params.age};
"#});
    assert_eq!(
        scripts::edit(&mut db, script.clone()).unwrap_err(),
        "script-approval-required"
    );
    script["approveNative"] = json!(true);
    let saved = scripts::edit(&mut db, script.clone()).unwrap();
    assert_eq!(
        scripts::edit(&mut db, script).unwrap_err(),
        "script-duplicate"
    );
    let mut data = json!({"action":"run","profileId":profile,"hash":saved["scripts"][0]["hash"],"id":saved["id"],"params":{"age":23}});
    let state = Backend(Arc::new(Mutex::new(root.load())));
    let report = scripts::run(&state, &data, true, &Default::default()).unwrap();
    assert_eq!(report["script"]["result"]["age"], 23);
    assert_eq!(report["script"]["logs"][0]["message"], "start");
    data["params"]["age"] = json!("invalid");
    assert_eq!(
        scripts::run(&state, &data, true, &Default::default()).unwrap_err(),
        "script-fields"
    );
    data["hash"] = json!("wrong");
    assert_eq!(
        scripts::run(&state, &data, true, &Default::default()).unwrap_err(),
        "script-changed"
    );
}

#[test]
#[ignore = "requires the built desktop executable"]
fn queue_scope_timeouts_and_cancel() {
    let tmp = Scratch::new();
    let mut db = tmp.load();
    let first = db.upsert("create", form()).unwrap();
    let mut next = form();
    next["seed"] = json!("12346");
    let second = db.upsert("create", next).unwrap();
    let code = "// @uuid test-queue\n// @name Queue\n// @author Test\n// @version 1.0.0\n// @inputs {\"delay\":{\"type\":\"integer\",\"title\":\"delay\"}}\n await sleep(params.delay);return params.delay;";
    let saved = scripts::edit(
        &mut db,
        json!({"action":"save","approveNative":true,"code":code,"source":"file:test.js"}),
    )
    .unwrap();
    let backend = Backend(Arc::new(Mutex::new(db)));
    tasks::watch(&backend);
    let owner = Some(Uuid::new_v4());
    let submit = |id: &str, delay: u32, timeout: u32| {
        tasks::submit(&backend,id,"script.run",json!({"profileId":id,"scriptId":saved["id"],"hash":saved["scripts"][0]["hash"],"params":{"delay":delay},"queueTimeoutMs":timeout}),owner,true).unwrap()["taskId"].as_str().unwrap().to_owned()
    };
    let running = submit(&first, 700, 4000);
    let expired = submit(&first, 0, 60);
    let cancel = submit(&first, 0, 3000);
    let other = submit(&second, 0, 3000);
    let access = |id: &str, c| backend.0.lock().unwrap().tasks.get(id, owner, c).unwrap();
    assert_eq!(access(&cancel, true)["status"], "cancelled");
    assert!(
        backend
            .0
            .lock()
            .unwrap()
            .tasks
            .get(&running, Some(Uuid::new_v4()), false)
            .is_err()
    );
    for _ in 0..160 {
        if access(&other, false)["status"] == "succeeded"
            && access(&expired, false)["status"] == "failed"
        {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(access(&running, false)["status"], "running");
    assert_eq!(access(&expired, false)["error"], "queue-timeout");
    assert_eq!(access(&other, false)["status"], "succeeded");
    for _ in 0..80 {
        if access(&running, false)["status"] == "succeeded" {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    assert_eq!(access(&running, false)["result"]["script"]["result"], 700);
}

#[test]
fn remote_protocol_and_identity() {
    let root = Scratch::new();
    let store = root.load();
    let owner = store.remote.owner;
    let device = store.remote.view(false)["deviceId"].clone();
    assert!(device.is_string());
    let state = Backend(Arc::new(Mutex::new(store)));
    let dispatch = |body: Value| remote::protocol::dispatch(&state, owner, &body);
    assert_eq!(
        dispatch(json!({"op":"hello"})).unwrap()["protocolVersion"],
        "1.4"
    );
    assert!(
        dispatch(json!({"op":"template.list","device":"iPhone"}))
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .all(|item| item["device"] == "iPhone")
    );
    assert!(dispatch(json!({"op":"profile.create","templateId":"ip13","width":20})).is_err());
    let profile=dispatch(json!({"op":"profile.create","templateId":"ip13","entry":"https://example.org","note":"备注","tag":"test","proxy":"socks5://localhost:1080","blockImages":true})).unwrap();
    assert!(profile.get("proxy").is_none());
    let id = &profile["id"];
    assert_eq!(
        dispatch(json!({"op":"profile.pages","profileId":id})).unwrap()["totalPages"],
        0
    );
    assert_eq!(
        dispatch(json!({"op":"profile.update","profileId":id,"name":"改名"})).unwrap()["name"],
        "改名"
    );
    assert_eq!(root.load().rows[id.as_str().unwrap()]["note"], "备注");
    assert!(dispatch(json!({"op":"profile.remove","profileId":id})).is_ok());
    assert_eq!(root.load().remote.view(false)["deviceId"], device);
    for address in [
        "ws://remote.example/?key=abc",
        "wss://example.org",
        "wss://user:pass@host/?key=a",
    ] {
        assert!(remote::update(&state, json!({"action":"connect","address":address})).is_err());
    }
}
#[test]
fn remote_socket() {
    use std::{
        net::{TcpListener, TcpStream},
        time::Duration,
    };
    use tungstenite::{Message, WebSocket};
    let root = Scratch::new();
    let mut store = root.load();
    let profile = store.upsert("create", form()).unwrap();
    let state = Backend(Arc::new(Mutex::new(store)));
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("ws://{}/agent?key=mock", server.local_addr().unwrap());
    let accept = || {
        let stream = server.accept().unwrap().0;
        stream
            .set_read_timeout(Some(Duration::from_secs(4)))
            .unwrap();
        tungstenite::accept(stream).unwrap()
    };
    fn next(ws: &mut WebSocket<TcpStream>) -> Value {
        loop {
            if let Message::Text(msg) = ws.read().unwrap() {
                return serde_json::from_str(&msg).unwrap();
            }
        }
    }
    fn ask(ws: &mut WebSocket<TcpStream>, cmd: &Value) -> Value {
        ws.send(Message::Text(cmd.to_string().into())).unwrap();
        next(ws)
    }
    remote::update(
        &state,
        json!({"action":"connect","address":address,"deviceName":"test","auto":true}),
    )
    .unwrap();
    let mut ws = accept();
    let info = next(&mut ws);
    assert_eq!(info["event"], "device.info");
    let cmd =
        json!({"op":"task.submit","taskOp":"profile.close","profileId":profile,"requestId":"req"});
    let ack = ask(&mut ws, &cmd);
    assert_eq!(ack["ok"], true);
    for status in ["queued", "running", "succeeded"] {
        let update = next(&mut ws);
        assert_eq!(update["event"], "task.updated");
        assert_eq!(update["task"]["status"], status)
    }
    remote::update(&state, json!({"action":"rename","deviceName":"renamed"})).unwrap();
    let renamed = next(&mut ws);
    assert_eq!(renamed["deviceName"], "renamed");
    drop(ws);
    let mut ws = accept();
    assert_eq!(next(&mut ws), renamed);
    let replay = ask(&mut ws, &cmd);
    assert_eq!(replay["result"]["taskId"], ack["result"]["taskId"]);
    assert_eq!(replay["result"]["status"], "succeeded");
    assert_eq!(
        ask(&mut ws, &json!({"requestId":"req","op":"hello"}))["error"]["code"],
        "request_conflict"
    );
    remote::update(&state, json!({"action":"disconnect"})).unwrap();
    let reopened = root.load();
    assert_eq!(reopened.remote.view(true)["address"], address);
    assert!(!snapshot(&reopened).to_string().contains("key=mock"));
}

#[test]
fn tls_handshake_failure_is_not_a_download() {
    // A loopback fixture deliberately speaks plaintext to a TLS-only request.
    let url = serve(vec![]).replacen("http:", "https:", 1);
    let error = engines::download(&url, false).unwrap().send().unwrap_err();
    assert_eq!(engines::download_error(error), "engine-tls");
}

#[test]
fn upgrade_requires_idle_store() {
    let tmp = Scratch::new();
    let mut store = tmp.load();
    assert!(!updates::busy(&store));
    store.trial_windows = 1;
    assert!(updates::busy(&store));
    store.trial_windows = 0;
    store.installing_update = true;
    assert!(updates::busy(&store));
}
