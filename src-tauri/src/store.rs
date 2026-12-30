use crate::logic::call;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub type Response = Result<Value, String>;
pub fn read(path: &Path) -> Response {
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
pub fn save(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension(Uuid::new_v4().to_string());
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut f = options.open(&tmp).map_err(|e| e.to_string())?;
    let written = f.write_all(bytes).and_then(|_| f.sync_all());
    drop(f);
    written.and_then(|_| fs::rename(&tmp, path)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}
pub fn platform() -> (&'static str, &'static str) {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        os => os,
    };
    (
        os,
        if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        },
    )
}
pub struct Store {
    pub root: PathBuf,
    pub rows: BTreeMap<String, Value>,
    pub vendors: Vec<Value>,
    pub sessions: BTreeMap<String, crate::sessions::Session>,
    pub starting: std::collections::BTreeSet<String>,
    pub tasks: crate::tasks::Tasks,
    pub scripts: Vec<Value>,
    pub remote: crate::remote::Remote,
    pub revision: u64,
    pub manifest: Value,
    pub installing_update: bool,
    pub trial_windows: usize,
    pub job: Option<crate::engines::Job>,
}
impl Store {
    pub fn load(root: PathBuf) -> Result<Self, String> {
        let (os, arch) = platform();
        let vendors = call("catalog", json!([os, arch]))?
            .as_array()
            .cloned()
            .ok_or("invalid-catalog")?;
        fs::create_dir_all(root.join("engines")).map_err(|e| e.to_string())?;
        let mut rows = BTreeMap::new();
        for entry in fs::read_dir(&root).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if path.extension().is_some_and(|s| s == "json") && Uuid::try_parse(id).is_ok() {
                let row = read(&path)?;
                if row["id"] != id {
                    return Err("invalid-profile-id".into());
                }
                rows.insert(id.to_string(), row);
            }
        }
        let manifest = read(&root.join("engines/remote-catalog.json")).unwrap_or_default();
        Ok(Self {
            scripts: crate::scripts::load(&root)?,
            remote: crate::remote::Remote::load(&root),
            manifest,
            installing_update: false,
            trial_windows: 0,
            job: None,
            tasks: Default::default(),
            sessions: Default::default(),
            starting: Default::default(),
            root,
            rows,
            vendors,
            revision: 1,
        })
    }
    pub fn engines(&self) -> Value {
        let root = self.root.join("engines");
        let choice = read(&root.join("default.json")).unwrap_or_default();
        let mut entries = vec![];
        for base in &self.vendors {
            let e = self.effective(base);
            let id = e["id"].as_str().unwrap();
            let dir = root.join(id);
            let installed = dir.join(e["file"].as_str().unwrap()).is_file();
            let meta = read(&dir.join("version.json")).unwrap_or_default();
            let version = meta["version"]
                .as_str()
                .unwrap_or_else(|| e["version"].as_str().unwrap());
            let refs = self.rows.values().filter(|p| p["engine"] == id).count();
            entries.push(json!({"id":id,"name":e["name"],"platform":e["platform"],"installed":installed,
               "installedVersion":if installed {version}else{""},"latestVersion":e["version"],
               "version":version,"ready":installed,"capabilities":e["capabilities"],"format":e["format"],
               "refs":refs,"running":self.engine_busy(id),"updateAvailable":installed && crate::engines::newer(&e["version"],&json!(version))}));
        }
        let preferred = entries
            .iter()
            .find(|e| e["ready"] == true && e["id"] == choice)
            .or_else(|| entries.iter().find(|e| e["ready"] == true))
            .or_else(|| entries.first())
            .map(|e| e["id"].as_str().unwrap())
            .unwrap_or("");
        let (os, arch) = platform();
        json!({"preferred":preferred,"entries":entries,"platform":format!("{os}-{arch}"),"writable":true,"job":self.job.as_ref().map(|job|job.view()),"manifestUrl":self.manifest["manifestUrl"],"checkedAt":self.manifest["checkedAt"],"checking":false})
    }
    pub fn accelerator(&self) -> String {
        fs::read_to_string(self.root.join("download-accelerator")).unwrap_or_default()
    }
    pub fn write_row(&mut self, id: &str, row: Value) -> Result<(), String> {
        if Uuid::try_parse(id).is_err() || row["id"] != id {
            return Err("invalid-profile-id".into());
        }
        save(
            &self.root.join(format!("{id}.json")),
            row.to_string().as_bytes(),
        )?;
        self.rows.insert(id.into(), row);
        self.revision += 1;
        Ok(())
    }
    pub fn upsert(&mut self, id: &str, mut data: Value) -> Result<String, String> {
        if self.busy(id) || self.tasks.busy(id) {
            return Err("active".into());
        }
        let old = self.rows.get(id);
        if id != "create" && old.is_none() {
            return Err("missing".into());
        }
        let id = if id == "create" {
            Uuid::new_v4().to_string()
        } else {
            id.into()
        };
        let engines = self.engines();
        if data["engine"].as_str().unwrap_or("").is_empty() {
            data["engine"] = engines["preferred"].clone();
        }
        let entry = engines["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["id"] == data["engine"])
            .ok_or("engine-missing")?;
        if !entry["capabilities"]["fixedAudio"].is_null() {
            data["audio"] = json!("")
        }
        let used = |n: u64| {
            self.rows
                .iter()
                .any(|(key, p)| key != &id && p["seed"] == n)
        };
        let seed = match data["seed"].as_str().unwrap_or("") {
            "" => {
                if let Some(v) = old.and_then(|p| p["seed"].as_u64()) {
                    v
                } else {
                    let start = (Uuid::new_v4().as_u128() % 90000) as u64;
                    (0..90000)
                        .map(|i| 10000 + (i + start) % 90000)
                        .find(|n| !used(*n))
                        .ok_or("seed-full")?
                }
            }
            text => text.parse::<u64>().map_err(|_| "seed-invalid")?,
        };
        if !(10000..=99999).contains(&seed) {
            return Err("seed-invalid".into());
        }
        if used(seed) {
            return Err("seed-used".into());
        }
        let mut row = call("profile", json!([data, seed, id]))?;
        if let Some(existing) = old {
            row["lastUsedAt"] = existing["lastUsedAt"].clone();
        }
        self.write_row(&id, row)?;
        Ok(id)
    }
    pub fn remove(&mut self, id: &str) -> Result<(), String> {
        if self.busy(id) || self.tasks.busy(id) {
            return Err("active".into());
        }
        if !self.rows.contains_key(id) || Uuid::try_parse(id).is_err() {
            return Err("missing".into());
        }
        for suffix in ["", ".sessions"] {
            let dir = self.root.join(format!("{id}{suffix}"));
            if dir.exists() {
                fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
            }
        }
        fs::remove_file(self.root.join(format!("{id}.json"))).map_err(|e| e.to_string())?;
        self.rows.remove(id);
        self.revision += 1;
        Ok(())
    }
}
