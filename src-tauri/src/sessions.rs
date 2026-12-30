use crate::{Backend, Response, Store, logic};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::mpsc, thread, time::Duration};
use veil_automation::{Browser, Connection};
pub struct Session {
    pub browser: Browser,
    pub headless: bool,
    pub engine: String,
    pub native_agent: String,
    watcher: thread::JoinHandle<()>,
}
impl Session {
    pub fn alive(&mut self) -> bool {
        !self.watcher.is_finished() && self.browser.running()
    }
}
pub fn open(
    state: &Backend,
    id: &str,
    headless: bool,
    script: bool,
) -> Result<(Connection, bool), String> {
    let (profile, dir, exe, engine, plan) = {
        let mut store = state.0.lock().map_err(|_| "state")?;
        if store.installing_update {
            return Err("update-busy".into());
        }
        store.reap();
        let profile = store.rows.get(id).ok_or("missing")?.clone();
        if let Some(active) = store.sessions.get(id) {
            if headless && !active.headless {
                return Err("script-headless-active".into());
            }
            if !headless && active.headless {
                return Err("active".into());
            }
            return Ok((active.browser.connection(), false));
        }
        let engine = profile["engine"]
            .as_str()
            .ok_or("engine-missing")?
            .to_string();
        let vendor = store
            .vendors
            .iter()
            .find(|e| e["id"] == engine)
            .ok_or("engine-missing")?;
        let exe = store
            .root
            .join("engines")
            .join(&engine)
            .join(vendor["file"].as_str().unwrap());
        if !exe.is_file() {
            return Err("engine-missing".into());
        }
        let list = store.engines();
        if list["job"]["id"] == engine && list["job"]["error"] != true {
            return Err("engine-busy".into());
        }
        let entry = list["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == engine)
            .unwrap();
        let plan = logic::call(
            "launchPlan",
            json!([
                profile,
                entry["version"],
                entry["capabilities"]["fixedAudio"]
            ]),
        )?;
        if !store.starting.insert(id.into()) {
            return Err("active".into());
        }
        (profile, store.root.join(id), exe, engine, plan)
    };
    let result = start(profile, dir, exe, engine, plan, headless, script);
    let mut store = state.0.lock().map_err(|_| "state")?;
    store.starting.remove(id);
    let session = result?;
    let conn = session.browser.connection();
    let mut profile = store.rows.get(id).ok_or("missing")?.clone();
    profile["lastUsedAt"] = json!(
        time::OffsetDateTime::now_utc()
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap()
    );
    store.write_row(id, profile)?;
    store.sessions.insert(id.into(), session);
    Ok((conn, true))
}
fn start(
    p: Value,
    dir: PathBuf,
    exe: PathBuf,
    engine: String,
    plan: Value,
    headless: bool,
    script: bool,
) -> Result<Session, String> {
    let mut args: Vec<String> =
        serde_json::from_value(plan["args"].clone()).map_err(|_| "bad-launch-plan")?;
    if let Some(proxy) = p["proxy"].as_str() {
        args.push(format!("--proxy-server={proxy}"));
    }
    let browser = Browser::start(&exe, &dir, headless, &args)?;
    let conn = browser.connection();
    let entries = if script {
        json!([])
    } else {
        p["entries"].clone()
    };
    let config = json!({"setup":{"context":plan["context"],"entries":entries,"blockImages":p["blockImages"]}});
    let (tx, rx) = mpsc::channel();
    let watcher = thread::spawn(move || {
        if let Err(e) = conn.evaluate(config, Duration::from_secs(365 * 86400), Some(tx))
            && !e.contains("closed")
            && !e.contains("disconnected")
        {
            eprintln!("Profile CDP: {e}")
        }
    });
    let native_agent = rx
        .recv_timeout(Duration::from_secs(20))
        .map_err(|_| "engine-initialization")?;
    Ok(Session {
        native_agent: if p["fingerprint"]["userAgent"]
            .as_str()
            .unwrap_or_default()
            .is_empty()
        {
            native_agent
        } else {
            String::new()
        },
        browser,
        headless,
        engine,
        watcher,
    })
}
impl Store {
    pub fn reap(&mut self) {
        self.sessions.retain(|_, s| s.alive());
    }
    pub fn busy(&self, id: &str) -> bool {
        self.starting.contains(id) || self.sessions.contains_key(id)
    }
    pub fn engine_busy(&self, engine: &str) -> bool {
        self.sessions.values().any(|s| s.engine == engine)
            || self
                .starting
                .iter()
                .any(|id| self.rows[id]["engine"] == engine)
    }
}
pub fn close(state: &Backend, id: &str) -> Result<(), String> {
    let session = {
        let mut store = state.0.lock().map_err(|_| "state")?;
        if store.starting.contains(id) {
            return Err("active".into());
        }
        let Some(session) = store.sessions.remove(id) else {
            return Ok(());
        };
        store.starting.insert(id.into());
        session
    };
    drop(session);
    state.0.lock().map_err(|_| "state")?.starting.remove(id);
    Ok(())
}
pub fn close_all(state: &Backend) -> Response {
    let ids = state
        .0
        .lock()
        .map_err(|_| "state")?
        .sessions
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    for id in &ids {
        close(state, id)?
    }
    let store = state.0.lock().map_err(|_| "state")?;
    let mut result = crate::ipc::activity(&store);
    result["closed"] = json!(ids.len());
    Ok(result)
}
