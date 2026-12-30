mod device;
pub mod protocol;
use crate::{
    Backend, Response,
    store::{read, save},
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    io::ErrorKind,
    path::Path,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tungstenite::{
    Message, client::connect_with_config, protocol::WebSocketConfig, stream::MaybeTlsStream,
};
use url::Url;
use uuid::Uuid;

pub struct Remote {
    pub owner: Uuid,
    pub address: String,
    device_id: String,
    source: &'static str,
    default_name: String,
    name: String,
    auto: bool,
    pub enabled: bool,
    generation: u64,
    status: &'static str,
    error: &'static str,
    ping: Option<u64>,
    count: usize,
    connected_at: Option<String>,
    inflight: HashSet<String>,
    cache: VecDeque<(String, Value, Value)>,
}
fn endpoint(s: &str) -> Result<String, String> {
    let u = Url::parse(s.trim()).map_err(|_| "remote-url")?;
    let loopback = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(u.scheme() == "wss" || u.scheme() == "ws" && loopback)
        || u.fragment().is_some()
        || u.password().is_some()
        || !u.username().is_empty()
        || !u
            .query_pairs()
            .any(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
    {
        return Err("remote-url".into());
    }
    Ok(u.into())
}
impl Remote {
    pub fn load(root: &Path) -> Self {
        let config = read(&root.join("remote.json")).unwrap_or_default();
        let (default_name, device_id, source) = device::identity(root).unwrap_or_default();
        let address = endpoint(config["address"].as_str().unwrap_or("")).unwrap_or_default();
        let auto = config["auto"] == true && !address.is_empty() && !device_id.is_empty();
        let error = if device_id.is_empty() {
            "invalid_device_id"
        } else {
            ""
        };
        Self {
            owner: Uuid::new_v4(),
            address,
            auto,
            enabled: auto,
            default_name,
            device_id,
            source,
            name: config["deviceName"].as_str().unwrap_or("").into(),
            error,
            generation: 0,
            ping: None,
            count: 0,
            status: "offline",
            connected_at: None,
            inflight: HashSet::new(),
            cache: VecDeque::new(),
        }
    }
    fn display_name(&self) -> &str {
        if self.name.is_empty() {
            &self.default_name
        } else {
            &self.name
        }
    }
    fn info(&self) -> Value {
        json!({"event":"device.info","deviceId":self.device_id,"deviceName":self.display_name()})
    }
    pub fn view(&self, full: bool) -> Value {
        let mut v = json!({"capabilities":protocol::CAPABILITIES,"state":self.status,"configured":!self.address.is_empty(),"auto":self.auto,"deviceName":self.display_name(),"defaultDeviceName":self.default_name,"customDeviceName":self.name,"deviceId":self.device_id,"deviceIdSource":self.source,"pingMs":self.ping,"lastError":self.error,"handledRequests":self.count,"connectedAt":self.connected_at});
        if full {
            v["address"] = json!(self.address)
        }
        v
    }
}
pub fn update(state: &Backend, body: Value) -> Response {
    let mut db = state.0.lock().map_err(|_| "state")?;
    let file = db.root.join("remote.json");
    let r = &mut db.remote;
    let action = body["action"].as_str().ok_or("remote-url")?;
    let name = body["deviceName"]
        .as_str()
        .unwrap_or(&r.name)
        .trim()
        .to_owned();
    if name.encode_utf16().count() > 128
        || name.chars().any(char::is_control)
        || r.device_id.is_empty()
    {
        return Err("remote-url".into());
    }
    let mut auto = r.auto;
    let mut enabled = r.enabled;
    let mut address = r.address.clone();
    match action {
        "disconnect" => {
            enabled = false;
            auto = false
        }
        "rename" => {}
        "connect" | "auto" => {
            auto = body["auto"] == true;
            if action == "connect" || auto {
                enabled = true;
                let raw = body["address"].as_str().unwrap_or("").trim();
                address = endpoint(if raw.is_empty() { &address } else { raw })?;
            }
        }
        _ => return Err("remote-url".into()),
    }
    save(
        &file,
        json!({"address":address,"auto":auto,"deviceName":name})
            .to_string()
            .as_bytes(),
    )?;
    let restart = address != r.address || enabled != r.enabled || action == "connect";
    if address != r.address {
        r.owner = Uuid::new_v4();
        r.cache.clear();
        r.inflight.clear();
        r.count = 0;
    }
    r.name = name;
    r.auto = auto;
    r.enabled = enabled;
    r.address = address;
    if restart {
        r.generation += 1;
        r.status = if enabled { "connecting" } else { "offline" };
        r.error = "";
        r.ping = None;
        r.connected_at = None;
    }
    let result = r.view(matches!(action, "auto" | "connect"));
    drop(db);
    if restart && enabled {
        start(state)
    }
    Ok(result)
}
pub fn start(state: &Backend) {
    let db = state.0.lock().unwrap();
    if !db.remote.enabled {
        return;
    }
    let generation = db.remote.generation;
    let owner = db.remote.owner;
    let url = db.remote.address.clone();
    drop(db);
    let state = state.clone();
    thread::spawn(move || {
        let mut delay = 500;
        loop {
            let result = connected(&state, generation, owner, &url);
            {
                let mut db = state.0.lock().unwrap();
                let r = &mut db.remote;
                if r.generation != generation || !r.enabled {
                    return;
                }
                if r.status == "online" {
                    delay = 500
                }
                r.ping = None;
                r.connected_at = None;
                if result == Err("unauthorized") {
                    r.enabled = false;
                    r.status = "failed";
                    r.error = "unauthorized";
                    return;
                }
                r.status = "retrying";
                r.error = result.err().unwrap_or("connection_lost");
            }
            thread::sleep(Duration::from_millis(delay));
            delay = (delay * 2).min(30000);
            if state.0.lock().unwrap().remote.generation != generation {
                return;
            }
        }
    });
}
fn reply(request: &Value, result: Response) -> Value {
    let id = request["requestId"].as_str();
    match result {
        Ok(value) => json!({"requestId":id,"ok":true,"result":value}),
        Err(e) => json!({"requestId":id,"ok":false,"error":protocol::error(&e)}),
    }
}
fn connected(state: &Backend, generation: u64, owner: Uuid, url: &str) -> Result<(), &'static str> {
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(65536))
        .max_frame_size(Some(65536));
    let (mut socket, _) = connect_with_config(url, Some(cfg), 0).map_err(|error| match error {
        tungstenite::Error::Tls(_) => "tls_error",
        _ => "connect_error",
    })?;
    let stream = match socket.get_ref() {
        MaybeTlsStream::Plain(s) => s,
        MaybeTlsStream::NativeTls(s) => s.get_ref(),
        _ => return Err("unsupported_transport"),
    };
    stream
        .set_read_timeout(Some(Duration::from_millis(40)))
        .map_err(|_| "read_timeout")?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|_| "write_timeout")?;
    let mut info = Value::Null;
    let mut last_ping = None;
    let mut next_ping = Instant::now();
    let (tx, rx) = mpsc::channel::<(Value, Value)>();
    let mut pending: HashMap<String, (Value, usize)> = HashMap::new();
    let mut buffered = VecDeque::new();
    {
        let mut db = state.0.lock().unwrap();
        if db.remote.generation != generation {
            return Ok(());
        }
        db.remote.status = "online";
        db.remote.error = "";
        db.remote.connected_at = Some(
            time::OffsetDateTime::now_utc()
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap(),
        );
        db.tasks.events.clear();
    }
    loop {
        let mut messages = vec![];
        {
            let mut db = state.0.lock().unwrap();
            if db.remote.generation != generation || !db.remote.enabled {
                return Ok(());
            }
            if db.remote.info() != info {
                info = db.remote.info();
                messages.push(info.clone());
            }
            for (cmd, result) in rx.try_iter() {
                let id = cmd["requestId"].as_str().unwrap();
                if let Some((_, n)) = pending.remove(id) {
                    messages.extend(std::iter::repeat_n(result, n));
                }
            }
            for (target, task) in db.tasks.events.drain(..) {
                if target == owner {
                    buffered.push_back(task)
                }
            }
            buffered.retain(|task| {
                if task["requestId"]
                    .as_str()
                    .and_then(|id| pending.get(id))
                    .is_some_and(|(cmd, _)| cmd["op"] == "task.submit")
                {
                    return true;
                }
                messages.push(json!({"event":"task.updated","task":protocol::view(task.clone())}));
                false
            });
        }
        for msg in messages {
            socket
                .send(Message::Text(msg.to_string().into()))
                .map_err(|_| "send_failed")?
        }
        if Instant::now() >= next_ping {
            if last_ping.is_some() {
                return Err("pong_timeout");
            }
            socket
                .send(Message::Ping(vec![1].into()))
                .map_err(|_| "ping_failed")?;
            last_ping = Some(Instant::now());
            next_ping = Instant::now() + Duration::from_secs(10);
        }
        let cmd: Value = match socket.read() {
            Ok(Message::Text(t)) => serde_json::from_str(&t).map_err(|_| "invalid_json")?,
            Ok(Message::Binary(b)) => serde_json::from_slice(&b).map_err(|_| "invalid_json")?,
            Ok(Message::Pong(_)) => {
                if let Some(sent) = last_ping.take() {
                    let mut db = state.0.lock().unwrap();
                    if db.remote.generation != generation {
                        return Ok(());
                    }
                    db.remote.ping = Some(sent.elapsed().as_millis() as u64);
                    next_ping = Instant::now() + Duration::from_secs(5);
                }
                continue;
            }
            Ok(Message::Close(_)) => return Err("disconnected"),
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e))
                if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) =>
            {
                continue;
            }
            Err(_) => return Err("disconnected"),
        };
        if cmd["op"] == "welcome" {
            if cmd["ok"] == false {
                return Err("unauthorized");
            }
            continue;
        }
        let id = cmd["requestId"].as_str().unwrap_or("");
        let mut instant = None;
        if id.trim().is_empty() || id.len() > 128 {
            instant = Some(reply(&Value::Null, Err("invalid_request".into())));
        } else if let Some((previous, count)) = pending.get_mut(id) {
            if *previous == cmd && *count < 16 {
                *count += 1;
                continue;
            }
            instant = Some(reply(&cmd, Err("request_conflict".into())));
        } else {
            let mut db = state.0.lock().unwrap();
            if db.remote.generation != generation {
                return Ok(());
            }
            if let Some((_, previous, result)) = db
                .remote
                .cache
                .iter()
                .find(|(key, _, _)| key == id)
                .cloned()
            {
                instant = Some(if previous != cmd {
                    reply(&cmd, Err("request_conflict".into()))
                } else if cmd["op"] == "task.submit" && result["ok"] == true {
                    reply(
                        &cmd,
                        db.tasks
                            .get(
                                result["result"]["taskId"].as_str().unwrap_or(""),
                                Some(owner),
                                false,
                            )
                            .map(protocol::view),
                    )
                } else {
                    result
                });
            } else if db.remote.inflight.len() >= 64 || !db.remote.inflight.insert(id.to_owned()) {
                instant = Some(reply(&cmd, Err("busy".into())))
            }
        }
        if let Some(msg) = instant {
            socket
                .send(Message::Text(msg.to_string().into()))
                .map_err(|_| "send_failed")?;
            continue;
        }
        pending.insert(id.into(), (cmd.clone(), 1));
        let tx = tx.clone();
        let shared = state.clone();
        thread::spawn(move || {
            let answer = reply(&cmd, protocol::dispatch(&shared, owner, &cmd));
            let mut db = shared.0.lock().unwrap();
            if db.remote.owner != owner {
                return;
            }
            db.remote
                .inflight
                .remove(cmd["requestId"].as_str().unwrap());
            db.remote.count += 1;
            if cmd["op"] != "profile.pages" {
                if db.remote.cache.len() >= 256 {
                    db.remote.cache.pop_front();
                }
                db.remote.cache.push_back((
                    cmd["requestId"].as_str().unwrap().into(),
                    cmd.clone(),
                    answer.clone(),
                ));
            }
            let _ = tx.send((cmd, answer));
        });
    }
}
