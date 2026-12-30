use crate::{
    Backend, logic,
    store::{Response, Store, platform, save},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use url::Url;
use uuid::Uuid;

#[derive(Clone)]
pub struct Job {
    id: String,
    action: String,
    progress: Arc<AtomicU64>,
    cancelled: Arc<AtomicBool>,
    error: Option<String>,
}
impl Job {
    pub fn view(&self) -> Value {
        json!({"id":self.id,"action":self.action,"error":self.error.is_some(),"message":self.error,"progress":self.progress.load(Ordering::Relaxed)})
    }
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Relaxed) {
            Err("engine-cancelled".into())
        } else {
            Ok(())
        }
    }
}
fn allowed(url: &Url) -> bool {
    let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    (url.scheme() == "https" || (local && url.scheme() == "http"))
        && url.username().is_empty()
        && url.password().is_none()
}
pub fn download(url: &str, manifest: bool) -> Result<reqwest::blocking::RequestBuilder, String> {
    let url = Url::parse(url).map_err(|_| "invalid-url")?;
    if !allowed(&url) {
        return Err("invalid-url".into());
    }
    let policy = if manifest {
        reqwest::redirect::Policy::none()
    } else {
        reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 8
                || !allowed(attempt.url())
                || attempt.url().scheme() != "https"
            {
                attempt.stop()
            } else {
                attempt.follow()
            }
        })
    };
    let client = reqwest::blocking::Client::builder()
        .tls_backend_native()
        .redirect(policy)
        .user_agent(concat!("Veil/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(if manifest { 12 } else { 600 }))
        .build()
        .map_err(|e| e.to_string())?;
    Ok(client.get(url))
}
pub fn read_manifest(url: String, accept: String) -> Option<String> {
    let response = download(&url, true)
        .ok()?
        .header("accept", accept)
        .send()
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let mut body = String::new();
    response.take(4_194_305).read_to_string(&mut body).ok()?;
    (body.len() <= 4_194_304).then_some(body)
}
pub fn newer(a: &Value, b: &Value) -> bool {
    let parts = |v: &Value| {
        v.as_str()
            .unwrap_or("")
            .split('.')
            .map(|s| s.parse::<u64>().unwrap_or_default())
            .collect::<Vec<_>>()
    };
    parts(a) > parts(b)
}
impl Store {
    pub fn effective(&self, base: &Value) -> Value {
        let remote = &self.manifest["remotes"][base["id"].as_str().unwrap()];
        let mut merged = base.clone();
        if remote["url"].is_string() && newer(&remote["version"], &base["version"]) {
            for key in ["version", "url", "digest", "format", "size"] {
                merged[key] = remote[key].clone()
            }
        }
        merged
    }
}
pub fn check(state: &Backend, body: Value) -> Response {
    let (os, arch) = platform();
    let manifest = body["manifestUrl"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| {
            state.0.lock().unwrap().manifest["manifestUrl"]
                .as_str()
                .unwrap_or("")
                .into()
        });
    let remotes = logic::call(
        "fetchRemoteCatalog",
        json!([{"platform":os,"arch":arch,"manifestUrl":manifest}]),
    )?;
    if remotes.as_object().is_none_or(|s| s.is_empty()) {
        return Err("engine-manifest".into());
    }
    let mut store = state.0.lock().map_err(|_| "state")?;
    let now = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap();
    let catalog = json!({"manifestUrl":manifest,"remotes":remotes,"checkedAt":now});
    save(
        &store.root.join("engines/remote-catalog.json"),
        catalog.to_string().as_bytes(),
    )?;
    store.manifest = catalog;
    Ok(store.engines())
}
pub fn manage(state: &Backend, body: Value) -> Response {
    let mut store = state.0.lock().map_err(|_| "state")?;
    if store.installing_update {
        return Err("update-busy".into());
    }
    let id = body["id"].as_str().ok_or("engine-id")?;
    let action = body["action"].as_str().ok_or("engine-action")?;
    let base = store
        .vendors
        .iter()
        .find(|v| v["id"] == id)
        .ok_or("engine-id")?;
    let spec = store.effective(base);
    let root = store.root.join("engines");
    let path = root.join(id);
    let exe = path.join(spec["file"].as_str().unwrap());
    if let Some(job) = &store.job
        && job.error.is_none()
    {
        if action == "cancel" && job.id == id {
            job.cancelled.store(true, Ordering::Relaxed);
            return Ok(store.engines());
        }
        return Err("engine-busy".into());
    }
    if store.engine_busy(id) && action != "default" {
        return Err("engine-busy".into());
    }
    match action {
        "trial" if exe.is_file() => {
            let trial_dir = root.join(format!(".trial-{}", Uuid::new_v4()));
            store.trial_windows += 1;
            drop(store);
            let stage = Stage(trial_dir);
            let mut browser = match veil_automation::Browser::start(&exe, &stage.0, false, &[]) {
                Ok(browser) => browser,
                Err(e) => {
                    state.0.lock().unwrap().trial_windows -= 1;
                    return Err(e);
                }
            };
            let shared = state.clone();
            std::thread::spawn(move || {
                while browser.running() {
                    std::thread::sleep(Duration::from_millis(500));
                }
                drop(browser);
                drop(stage);
                shared.0.lock().unwrap().trial_windows -= 1;
            });
            return Ok(state.0.lock().map_err(|_| "state")?.engines());
        }
        "default" if exe.is_file() => {
            save(&root.join("default.json"), json!(id).to_string().as_bytes())?
        }
        "uninstall"
            if exe.is_file()
                && store.engines()["preferred"] != id
                && !store.rows.values().any(|p| p["engine"] == id) =>
        {
            fs::remove_dir_all(path).map_err(|e| e.to_string())?;
        }
        "install" | "update" => {
            let job = Job {
                id: id.into(),
                action: action.into(),
                progress: Arc::default(),
                cancelled: Arc::default(),
                error: None,
            };
            let prefix = store.accelerator();
            store.job = Some(job.clone());
            let shared = state.clone();
            std::thread::spawn(move || {
                let result = install(&root, &spec, &prefix, &job);
                if let Ok(mut db) = shared.0.lock() {
                    db.job = match result {
                        Err(error) if error != "engine-cancelled" => Some(Job {
                            error: Some(error),
                            ..job
                        }),
                        _ => None,
                    }
                }
            });
        }
        _ => return Err("engine-operation".into()),
    }
    Ok(store.engines())
}
struct Stage(PathBuf);
impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn command(cmd: &mut Command) -> Result<(), String> {
    let result = cmd.status().map_err(|e| e.to_string())?;
    if result.success() {
        Ok(())
    } else {
        Err("engine-unpack".into())
    }
}
fn find_ext(dir: &Path, ext: &str) -> Result<PathBuf, String> {
    fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|e| e == ext))
        .ok_or("engine-layout".into())
}
fn unpack(archive: &Path, out: &Path, format: &str) -> Result<(), String> {
    match format {
        "dmg" if cfg!(target_os = "macos") => {
            let mount = out.with_extension("mount");
            fs::create_dir(&mount).map_err(|e| e.to_string())?;
            command(
                Command::new("hdiutil")
                    .args([
                        "attach",
                        "-readonly",
                        "-nobrowse",
                        "-noautoopen",
                        "-mountpoint",
                    ])
                    .arg(&mount)
                    .arg(archive),
            )?;
            let result = find_ext(&mount, "app").and_then(|source| {
                command(
                    Command::new("ditto")
                        .arg(source)
                        .arg(out.join("Chromium.app")),
                )
            });
            command(Command::new("hdiutil").arg("detach").arg(mount))?;
            result
        }
        "exe" if cfg!(windows) => {
            let bin = Path::new(r"C:\Program Files\7-Zip\7z.exe");
            if !bin.is_file() {
                return Err("engine-7zip-required".into());
            }
            let unpack = out.with_extension("7z");
            let extract = |file: &Path| {
                command(
                    Command::new(bin)
                        .args(["x", "-y"])
                        .arg(format!("-o{}", unpack.display()))
                        .arg(file),
                )
            };
            extract(archive)?;
            extract(&find_ext(&unpack, "7z")?)?;
            fs::rename(unpack.join("Chrome-bin"), out).map_err(|e| e.to_string())
        }
        "tar.gz" | "tar.xz" | "zip" => command(
            Command::new("tar")
                .arg("-xf")
                .arg(archive)
                .arg("-C")
                .arg(out),
        ),
        _ => Err("engine-format".into()),
    }
}
fn install(root: &Path, spec: &Value, prefix: &str, job: &Job) -> Result<(), String> {
    let stage = Stage(root.join(format!(".install-{}", Uuid::new_v4())));
    fs::create_dir(&stage.0).map_err(|e| e.to_string())?;
    let archive = stage.0.join("archive");
    let hash = spec["digest"].as_str().unwrap_or_default();
    let url = if hash.is_empty() {
        spec["url"].clone()
    } else {
        logic::call("githubDownloadUrl", json!([spec["url"], prefix]))?
    };
    let mut response = download(url.as_str().ok_or("engine-url")?, false)?
        .send()
        .map_err(download_error)?;
    if !response.status().is_success() {
        return Err("engine-download".into());
    }
    let total = response.content_length().unwrap_or_default();
    let mut file = fs::File::create(&archive).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut bytes = 0u64;
    let mut buf = vec![0u8; 131072];
    loop {
        job.check()?;
        let n = response.read(&mut buf).map_err(|_| "engine-download")?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > 2147483648 {
            return Err("engine-size".into());
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        hasher.update(&buf[..n]);
        if total > 0 {
            job.progress.store(90 * bytes / total, Ordering::Relaxed)
        }
    }
    drop(file);
    if !hash.is_empty() && format!("{:x}", hasher.finalize()) != hash {
        return Err("engine-digest".into());
    }
    if spec["size"]
        .as_u64()
        .is_some_and(|size| size > 0 && size != bytes)
    {
        return Err("engine-size".into());
    }
    let out = stage.0.join("extracted");
    fs::create_dir(&out).map_err(|e| e.to_string())?;
    job.check()?;
    job.progress.store(95, Ordering::Relaxed);
    unpack(
        &archive,
        &out,
        spec["format"].as_str().ok_or("engine-format")?,
    )?;
    let exe = out.join(spec["file"].as_str().unwrap());
    if !exe.is_file() && cfg!(target_os = "macos") {
        fs::rename(
            find_ext(&out, "app")?,
            out.join(spec["file"].as_str().unwrap().split('/').next().unwrap()),
        )
        .map_err(|e| e.to_string())?;
    }
    if !exe.is_file()
        || !exe
            .canonicalize()
            .map_err(|e| e.to_string())?
            .starts_with(out.canonicalize().map_err(|e| e.to_string())?)
    {
        return Err("engine-layout".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(exe, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    save(
        &out.join("version.json"),
        json!({"version":spec["version"],"digest":hash})
            .to_string()
            .as_bytes(),
    )?;
    job.check()?;
    let dest = root.join(&job.id);
    let backup = root.join(format!(".backup-{}", Uuid::new_v4()));
    if dest.exists() {
        fs::rename(&dest, &backup).map_err(|e| e.to_string())?;
    }
    if let Err(e) = fs::rename(out, &dest) {
        if backup.exists() {
            fs::rename(&backup, &dest).map_err(|e| e.to_string())?;
        }
        return Err(e.to_string());
    }
    if backup.exists() {
        let _ = fs::remove_dir_all(backup);
    }
    Ok(())
}

pub(super) fn download_error(error: reqwest::Error) -> &'static str {
    let mut current: Option<&(dyn std::error::Error + 'static)> = Some(&error);
    while let Some(cause) = current {
        if cause.is::<native_tls::Error>() {
            return "engine-tls";
        }
        current = cause.source();
    }
    "engine-download"
}
