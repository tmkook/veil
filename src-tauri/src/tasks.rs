use crate::{Backend, Response, Store, scripts, sessions};
use serde_json::{Value, json};
use std::{
    collections::{HashSet, VecDeque},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

pub struct Task {
    pub record: Value,
    pub owner: Option<Uuid>,
    payload: Value,
    deadline: Instant,
    cancel: Arc<AtomicBool>,
    done: Option<mpsc::Sender<Response>>,
}
impl Task {
    fn active(&self) -> bool {
        self.done.is_some()
    }
}
#[derive(Default)]
pub struct Tasks {
    records: VecDeque<Task>,
    workers: HashSet<String>,
    pub events: VecDeque<(Uuid, Value)>,
}
fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap()
}
impl Tasks {
    pub fn status(&self, db: &Store, id: &str) -> Value {
        let mut status = if db.starting.contains(id) {
            "warming"
        } else if db.sessions.contains_key(id) {
            "open"
        } else {
            "closed"
        };
        let mut queued = 0;
        for task in self
            .records
            .iter()
            .filter(|t| t.active() && t.record["profileId"] == id)
        {
            if task.record["status"] == "queued" {
                queued += 1;
                if matches!(status, "open" | "closed") {
                    status = "queued"
                }
            } else {
                status = match task.record["op"].as_str() {
                    Some("open") => "warming",
                    Some("close") => "closing",
                    _ => "executing",
                }
            }
        }
        json!({"state":status,"queued":queued,"lastUsedAt":db.rows[id]["lastUsedAt"]})
    }
    pub fn busy(&self, id: &str) -> bool {
        self.records
            .iter()
            .any(|t| t.active() && t.record["profileId"] == id)
    }
    pub fn list(&self, owner: Option<Uuid>, id: &str) -> Value {
        Value::Array(
            self.records
                .iter()
                .rev()
                .filter(|t| {
                    (owner.is_none() || t.owner == owner)
                        && (id.is_empty() || t.record["profileId"] == id)
                })
                .take(100)
                .map(|t| {
                    let mut out = t.record.clone();
                    let fields = out.as_object_mut().unwrap();
                    fields.remove("result");
                    fields.remove("logs");
                    out
                })
                .collect(),
        )
    }
    fn emit(&mut self, index: usize) {
        let t = &self.records[index];
        if let Some(owner) = t.owner {
            if self.events.len() >= 256 {
                self.events.pop_front();
            }
            self.events.push_back((owner, t.record.clone()));
        }
    }
    fn finish(&mut self, index: usize, result: Response) {
        let t = &mut self.records[index];
        let Some(done) = t.done.take() else { return };
        t.record["finishedAt"] = json!(now());
        match &result {
            Ok(value) => {
                t.record["status"] = match value["script"]["status"].as_str() {
                    Some("failed") => {
                        t.record["error"] = json!("script-failed");
                        json!("failed")
                    }
                    Some("warning") => json!("warning"),
                    _ => json!("succeeded"),
                };
                t.record["result"] = value.clone();
                if value["script"]["logs"].is_array() {
                    t.record["logs"] = value["script"]["logs"].clone();
                }
            }
            Err(e) if e == "cancelled" => t.record["status"] = json!("cancelled"),
            Err(e) => {
                t.record["status"] = json!("failed");
                t.record["error"] = json!(e)
            }
        }
        t.payload = Value::Null;
        self.emit(index);
        let _ = done.send(result);
    }
    pub fn get(&mut self, id: &str, owner: Option<Uuid>, cancel: bool) -> Response {
        let i = self
            .records
            .iter()
            .position(|t| t.record["taskId"] == id && (owner.is_none() || owner == t.owner))
            .ok_or("task-not-found")?;
        if cancel && self.records[i].record["status"] == "queued" {
            self.finish(i, Err("cancelled".into()))
        }
        Ok(self.records[i].record.clone())
    }
    pub fn shutdown(&mut self) {
        for i in 0..self.records.len() {
            self.records[i].cancel.store(true, Ordering::Relaxed);
            if self.records[i].record["status"] == "queued" {
                self.finish(i, Err("cancelled".into()))
            }
        }
    }
    fn expire(&mut self) {
        for i in 0..self.records.len() {
            if self.records[i].record["status"] == "queued"
                && Instant::now() >= self.records[i].deadline
            {
                self.finish(i, Err("queue-timeout".into()))
            }
        }
    }
}
pub fn submit(
    state: &Backend,
    id: &str,
    op: &str,
    mut payload: Value,
    owner: Option<Uuid>,
    background: bool,
) -> Response {
    let (tx, rx) = mpsc::channel();
    let task_id = Uuid::new_v4().to_string();
    let mut db = state.0.lock().map_err(|_| "state")?;
    if db.installing_update {
        return Err("update-busy".into());
    }
    db.reap();
    let row = db.rows.get(id).ok_or("profile-not-found")?;
    let mut record = json!({"taskId":task_id,"profileId":id,"profileName":row["name"],"op":op,"source":if owner.is_some(){"remote"}else{"local"},"status":"queued","createdAt":now()});
    if owner.is_some() {
        record["requestId"] = payload["requestId"].clone();
    }
    let timeout = payload
        .get("queueTimeoutMs")
        .map_or(Some(120000), Value::as_u64)
        .filter(|n| (1..=600000).contains(n))
        .ok_or("invalid-request")?;
    if op == "script.run" {
        if owner.is_some() {
            payload["id"] = payload["scriptId"].clone();
        }
        let item = db
            .scripts
            .iter()
            .find(|s| s["id"] == payload["id"])
            .ok_or("script-not-found")?;
        if item["approvedHash"] != item["hash"] {
            return Err("script-approval-required".into());
        }
        if item["hash"] != payload["hash"] {
            return Err("script-hash-mismatch".into());
        }
        if ["headless", "closeAfter"]
            .iter()
            .any(|k| payload.get(k).is_some_and(|v| !v.is_boolean()))
        {
            return Err("invalid-request".into());
        }
        if payload["headless"] == true && db.sessions.get(id).is_some_and(|s| !s.headless) {
            return Err("script-headless-active".into());
        }
        if owner.is_some() {
            let params = payload.get("params").cloned().unwrap_or(json!({}));
            if params
                .as_object()
                .is_none_or(|o| o.keys().any(|k| item["fields"].get(k).is_none()))
            {
                return Err("script-fields".into());
            }
            crate::logic::call(
                "normalizeScriptParams",
                json!([item["fields"], params, false]),
            )?;
        }
        record["scriptId"] = item["id"].clone();
        record["scriptName"] = item["meta"]["name"].clone();
    }
    let tasks = &mut db.tasks;
    tasks.expire();
    if (!tasks.workers.contains(id) && tasks.workers.len() >= 128)
        || tasks
            .records
            .iter()
            .filter(|t| t.active() && t.record["profileId"] == id)
            .count()
            >= 32
    {
        return Err("queue-full".into());
    }
    while tasks.records.len() >= 100 {
        let Some(index) = tasks.records.iter().position(|t| !t.active()) else {
            break;
        };
        tasks.records.remove(index);
    }
    tasks.records.push_back(Task {
        record: record.clone(),
        owner,
        payload,
        deadline: Instant::now() + Duration::from_millis(timeout),
        cancel: Arc::default(),
        done: Some(tx),
    });
    tasks.emit(tasks.records.len() - 1);
    if tasks.workers.insert(id.into()) {
        let shared = state.clone();
        let id = id.to_string();
        thread::spawn(move || drain(shared, id));
    }
    drop(db);
    if background {
        Ok(record)
    } else {
        rx.recv().map_err(|_| "task-failed")?
    }
}
fn drain(state: Backend, id: String) {
    loop {
        let (task_id, op, payload, remote, cancel) = {
            let mut db = state.0.lock().unwrap();
            let tasks = &mut db.tasks;
            tasks.expire();
            let Some(i) = tasks
                .records
                .iter()
                .position(|t| t.record["profileId"] == id && t.record["status"] == "queued")
            else {
                tasks.workers.remove(&id);
                return;
            };
            let task = &mut tasks.records[i];
            task.record["status"] = json!("running");
            task.record["startedAt"] = json!(now());
            let next = (
                task.record["taskId"].clone(),
                task.record["op"].clone(),
                task.payload.take(),
                task.owner.is_some(),
                task.cancel.clone(),
            );
            tasks.emit(i);
            next
        };
        let start = Instant::now();
        let result = match op.as_str() {
            Some("open") => {
                sessions::open(&state, &id, false, false).map(|_| json!({"id":id,"open":true}))
            }
            Some("close") => sessions::close(&state, &id).map(|_| json!({"id":id,"open":false})),
            Some("inspect") => crate::diagnostics::inspect(&state, &id, payload["details"] == "1"),
            Some("script.run") => scripts::run(&state, &payload, remote, &cancel),
            _ => Err("unsupported-op".into()),
        };
        let mut db = state.0.lock().unwrap();
        let tasks = &mut db.tasks;
        let index = tasks
            .records
            .iter()
            .position(|t| t.record["taskId"] == task_id)
            .unwrap();
        tasks.records[index].record["durationMs"] = json!(start.elapsed().as_millis());
        tasks.finish(index, result);
    }
}
pub fn watch(state: &Backend) {
    let weak = Arc::downgrade(&state.0);
    thread::spawn(move || {
        while let Some(state) = weak.upgrade() {
            if let Ok(mut db) = state.lock() {
                db.tasks.expire();
                db.reap()
            }
            drop(state);
            thread::sleep(Duration::from_millis(100))
        }
    });
}
