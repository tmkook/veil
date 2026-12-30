use crate::{Backend, Response, logic, store::save};
use serde_json::{Value, json};
use std::{
    fs,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const PUBLIC_KEY: &str = match option_env!("VEIL_TAURI_PUBLIC_KEY") {
    Some(key) => key,
    None => "",
};
#[derive(Default, Clone)]
pub struct Updates(Arc<Mutex<Progress>>);
#[derive(Default)]
struct Progress {
    enabled: bool,
    automatic: bool,
    generation: u64,
    next: Option<Instant>,
    status: Option<&'static str>,
    progress: u64,
    ready: Option<(Update, Vec<u8>)>,
}

const PERIOD: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY: Duration = Duration::from_secs(30 * 60);
impl Progress {
    fn begin(&mut self, auto: bool, now: Instant) -> Option<u64> {
        if !matches!(self.status, None | Some("failed"))
            || (auto && (!self.enabled || self.next.is_some_and(|deadline| deadline > now)))
        {
            return None;
        }
        self.generation += 1;
        self.automatic = auto;
        self.status = Some("checking");
        self.progress = 0;
        self.next = Some(now + PERIOD);
        Some(self.generation)
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.next = None;
        if !enabled && self.automatic && self.status != Some("installing") {
            // A late network response must not re-arm an update after opt-out.
            self.generation += 1;
            self.ready = None;
            self.status = None;
            self.progress = 0;
            self.automatic = false;
        }
    }

    fn failed(&mut self) {
        self.status = Some("failed");
        self.next = Some(Instant::now() + RETRY);
    }
}
impl Updates {
    fn view(&self) -> Value {
        let p = self.0.lock().unwrap();
        json!({"state":p.status.unwrap_or("idle"),"progress":p.progress,"automatic":p.automatic,"generation":p.generation,"auto":p.enabled,"configured":!PUBLIC_KEY.is_empty() && !crate::install::verifying() && !crate::smoke_test()})
    }
}

fn auto_path(db: &Backend) -> std::path::PathBuf {
    db.0.lock().unwrap().root.join("auto-update")
}
fn auto_enabled(path: &std::path::Path) -> bool {
    match fs::read_to_string(path) {
        Ok(value) => value.trim() == "1",
        Err(err) => err.kind() == std::io::ErrorKind::NotFound,
    }
}
fn notify(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("window.dispatchEvent(new Event('veil:update'))");
    }
}

// The native scheduler also runs while the WebView is hidden in the tray.
pub fn start(app: &AppHandle) {
    if PUBLIC_KEY.is_empty() {
        return;
    }
    let updates = app.state::<Updates>().inner().clone();
    updates.0.lock().unwrap().enabled = auto_enabled(&auto_path(&app.state::<Backend>()));
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let (generation, waiting) = {
                let mut p = updates.0.lock().unwrap();
                (p.begin(true, Instant::now()), p.status == Some("ready"))
            };
            if let Some(id) = generation {
                prepare(&app, &updates, id, None).await;
            } else if waiting {
                notify(&app);
            }
        }
    });
}

async fn prepare(app: &AppHandle, shared: &Updates, id: u64, tag: Option<String>) {
    notify(app);
    let result = async {
        let Some(update) = latest(app).await? else {
            return Ok(None);
        };
        if tag.is_some_and(|t| t != format!("v{}", update.version)) {
            return Err("version-changed".to_owned());
        }
        {
            let mut p = shared.0.lock().unwrap();
            if p.generation != id {
                return Ok(None);
            }
            p.status = Some("downloading");
        }
        notify(app);
        let mut bytes = 0;
        // The updater verifies the signature and signed version before returning.
        let body = update
            .download(
                |n, total| {
                    bytes += n as u64;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        let mut p = shared.0.lock().unwrap();
                        if p.generation == id {
                            p.progress = (bytes * 100 / total).min(99);
                        }
                    }
                },
                || {},
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(Some((update, body)))
    }
    .await;
    {
        let mut p = shared.0.lock().unwrap();
        if p.generation != id {
            return;
        }
        match result {
            Ok(Some(package)) => {
                p.ready = Some(package);
                p.progress = 100;
                p.status = Some("ready");
            }
            Ok(None) => p.status = None,
            Err(_) => p.failed(),
        }
    }
    notify(app);
}

pub(crate) fn busy(store: &crate::Store) -> bool {
    store.installing_update
        || !store.sessions.is_empty()
        || !store.starting.is_empty()
        || store.trial_windows > 0
        || store.rows.keys().any(|id| store.tasks.busy(id))
        || store
            .job
            .as_ref()
            .is_some_and(|j| j.view()["error"] == false)
}

async fn latest(app: &AppHandle) -> Result<Option<Update>, String> {
    if PUBLIC_KEY.is_empty() {
        return Err("unsigned-build".into());
    }
    let updater = app
        .updater_builder()
        .pubkey(PUBLIC_KEY)
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;
    let mut candidate = updater.check().await.map_err(|e| e.to_string())?;
    if let Some(update) = candidate.as_mut() {
        let source = update.download_url.as_str();
        if !source.starts_with("https://github.com/tmkook/veil/releases/download/")
            && !source.starts_with("https://raw.githubusercontent.com/tmkook/veil/gh-pages/tauri/")
        {
            return Err("update-source".into());
        }
        let prefix = app
            .state::<Backend>()
            .0
            .lock()
            .map_err(|_| "state")?
            .accelerator();
        let url = logic::call("githubDownloadUrl", json!([source, prefix]))?;
        update.download_url = url
            .as_str()
            .ok_or("update-source")?
            .parse()
            .map_err(|_| "update-source")?;
    }
    Ok(candidate)
}
pub async fn request(app: AppHandle, method: &str, path: &str, data: Value) -> Response {
    let updates = app.state::<Updates>().inner().clone();
    let db = app.state::<Backend>();
    match (method, path) {
        ("GET", "/updates/latest") => {
            if PUBLIC_KEY.is_empty() {
                let release = reqwest::Client::new()
                    .get("https://api.github.com/repos/tmkook/veil/releases/latest")
                    .header("User-Agent", "Veil")
                    .timeout(Duration::from_secs(12))
                    .send()
                    .await
                    .map_err(|_| "update-check")?
                    .error_for_status()
                    .map_err(|_| "update-check")?
                    .json::<Value>()
                    .await
                    .map_err(|_| "update-check")?;
                let tag = release["tag_name"].as_str().ok_or("update-check")?;
                let version = tag.strip_prefix('v').ok_or("update-check")?;
                return Ok(
                    json!({"tag":tag,"available":crate::engines::newer(&json!(version),&json!(env!("CARGO_PKG_VERSION"))),"installable":false}),
                );
            }
            let version = latest(&app)
                .await?
                .map(|update| format!("v{}", update.version));
            Ok(json!({"available":version.is_some(),"tag":version,"installable":true}))
        }
        ("POST", "/updates/settings") => {
            let configured =
                !PUBLIC_KEY.is_empty() && !crate::install::verifying() && !crate::smoke_test();
            match data["command"].as_str() {
                Some(cmd @ ("enable" | "disable")) if configured => {
                    let path = auto_path(&db);
                    let mut p = updates.0.lock().unwrap();
                    let enabled = cmd == "enable";
                    save(&path, if enabled { b"1" } else { b"0" })?;
                    p.set_enabled(enabled);
                    drop(p);
                    notify(&app);
                }
                Some("status") => {}
                _ => return Err("update-command".into()),
            }
            let p = updates.0.lock().unwrap();
            Ok(json!({"configured":configured,"auto":p.enabled,"failed":p.status==Some("failed")}))
        }
        ("POST", "/updates/prepare") => {
            let tag = data["tag"].as_str().ok_or("invalid-tag")?.to_string();
            let id = updates
                .0
                .lock()
                .unwrap()
                .begin(false, Instant::now())
                .ok_or("update-busy")?;
            let shared = updates.clone();
            tauri::async_runtime::spawn(async move { prepare(&app, &shared, id, Some(tag)).await });
            Ok(updates.view())
        }
        ("GET", "/updates/status") => Ok(updates.view()),
        ("POST", "/updates/install") => {
            let (update, bytes) = {
                let mut store = db.0.lock().map_err(|_| "state")?;
                store.reap();
                if busy(&store) {
                    return Ok(updates.view());
                }
                let mut p = updates.0.lock().unwrap();
                if data["generation"] != p.generation {
                    return Err("update-stale".into());
                }
                let package = p.ready.take().ok_or("update-not-ready")?;
                p.status = Some("installing");
                // Exclude new remote tasks and engine jobs until the installer exits.
                store.installing_update = true;
                package
            };
            let shared = updates.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if update.install(bytes).is_ok() {
                    app.request_restart()
                } else {
                    app.state::<Backend>().0.lock().unwrap().installing_update = false;
                    shared.0.lock().unwrap().failed();
                    notify(&app);
                }
            });
            Ok(updates.view())
        }
        _ => Err("unknown-route".into()),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signed_install_defaults_on_and_respects_opt_out() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        assert!(auto_enabled(&path));
        fs::write(&path, "0").unwrap();
        assert!(!auto_enabled(&path));
        fs::write(&path, "1").unwrap();
        assert!(auto_enabled(&path));
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn auto_update_schedule_and_cancellation() {
        let mut p = Progress::default();
        let now = Instant::now();
        assert!(p.begin(true, now).is_none());
        p.set_enabled(true);
        let first = p.begin(true, now).unwrap();
        assert!(p.begin(true, now).is_none());
        p.status = None;
        assert!(
            p.begin(true, now + PERIOD - Duration::from_secs(1))
                .is_none()
        );
        assert!(p.begin(true, now + PERIOD).is_some());
        p.status = Some("ready");
        let active = p.generation;
        p.set_enabled(false);
        assert!(p.generation > active && active > first);
        assert!(p.status.is_none());
        assert!(p.begin(false, now).is_some());
        p.set_enabled(false);
        assert_eq!(p.status, Some("checking"));
    }
}
