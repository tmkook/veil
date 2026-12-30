//! Pinned frontend inputs are build tools, never application resources.
//! Archive integrity is checked on every build, including cache hits.
use base64::{Engine, engine::general_purpose::STANDARD};
use flate2::read::GzDecoder;
use sha2::{Digest, Sha512};
use std::{
    collections::BTreeMap, env, fs, io::Write, path::Path, process::Command, time::Duration,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn compiler() -> String {
    let os = match env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        os => os,
    };
    let arch = match env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        arch => arch,
    };
    format!("@esbuild/{os}-{arch}")
}
fn unpack(cache: &Path, work: &Path, spec: &str, checksum: &str) -> Result<()> {
    let (name, version) = spec.rsplit_once('@').ok_or("missing frontend version")?;
    let file = cache.join(format!("{}.tgz", spec.replace('/', "-")));
    let valid = |bytes: &[u8]| STANDARD.encode(Sha512::digest(bytes)) == checksum;
    let archive = match fs::read(&file) {
        Ok(bytes) if valid(&bytes) => bytes,
        _ => {
            if env::var("CARGO_NET_OFFLINE").as_deref() == Ok("true") {
                return Err(format!("missing verified cache for {spec}").into());
            }
            let package = name.rsplit('/').next().unwrap();
            let url = format!("https://registry.npmjs.org/{name}/-/{package}-{version}.tgz");
            let response = reqwest::blocking::Client::builder()
                .https_only(true)
                .timeout(Duration::from_secs(90))
                .build()?
                .get(url)
                .send()?
                .error_for_status()?;
            let bytes = response.bytes()?;
            if !valid(&bytes) {
                return Err(format!("invalid checksum: {spec}").into());
            }
            fs::create_dir_all(cache)?;
            let mut tmp = tempfile::NamedTempFile::new_in(cache)?;
            tmp.write_all(&bytes)?;
            tmp.persist(&file)?;
            bytes.to_vec()
        }
    };
    let target = work.join("node_modules").join(name);
    fs::create_dir_all(target.parent().unwrap())?;
    tar::Archive::new(GzDecoder::new(&archive[..])).unpack(work)?;
    fs::rename(work.join("package"), target)?;
    Ok(())
}
fn copy_sources(source: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let next = dest.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_sources(&entry.path(), &next)?
        } else if entry.file_type()?.is_file() {
            fs::copy(entry.path(), next)?;
        }
    }
    Ok(())
}
pub fn build() -> Result<()> {
    let cache = dirs::cache_dir()
        .ok_or("missing system cache")?
        .join("veil-build/frontend");
    let tmp = tempfile::tempdir()?;
    let work = tmp.path();
    let tool = compiler();
    let lock: BTreeMap<String, String> = serde_json::from_str(include_str!("frontend.lock.json"))?;
    for (spec, digest) in lock {
        if !spec.starts_with("@esbuild/") || spec.starts_with(&format!("{tool}@")) {
            unpack(&cache, work, &spec, &digest)?;
        }
    }
    let modules = work.join("node_modules");
    let binary = modules.join(tool).join(if cfg!(windows) {
        "esbuild.exe"
    } else {
        "bin/esbuild"
    });
    copy_sources(Path::new("../src"), &work.join("src"))?;
    copy_sources(Path::new("ui"), &work.join("src-tauri/ui"))?;
    fs::copy("../tsconfig.json", work.join("tsconfig.json"))?;
    let target = env::current_dir()?.parent().unwrap().join("target");
    let out = target.join("veil-ui");
    fs::create_dir_all(&out)?;
    for (input, output, flags) in [
        (
            "src-tauri/ui/main.ts",
            "veil-ui/ui.js",
            &[
                "--format=esm",
                "--minify",
                "--jsx=automatic",
                "--jsx-import-source=hono/jsx",
            ][..],
        ),
        (
            "src/shared/logic.ts",
            "logic.js",
            &["--format=iife", "--global-name=logic"][..],
        ),
        (
            "src/diagnostics/inspect.ts",
            "inspect.js",
            &["--format=iife", "--global-name=diagnostics"][..],
        ),
    ] {
        let status = Command::new(&binary)
            .current_dir(work)
            .arg(input)
            .args(["--bundle", "--target=es2022", "--tsconfig=tsconfig.json"])
            .args(flags)
            .arg(format!("--outfile={}", target.join(output).display()))
            .status()?;
        if !status.success() {
            return Err(format!("failed to bundle {input}").into());
        }
    }
    fs::copy(
        modules.join("basecoat-css/dist/basecoat.cdn.min.css"),
        out.join("basecoat.css"),
    )?;
    let mut notices = fs::File::create(out.join("third-party.txt"))?;
    for name in ["hono", "lucide", "basecoat-css"] {
        let path = fs::read_dir(modules.join(name))?
            .flatten()
            .find(|entry| entry.file_name().to_string_lossy().starts_with("LICENSE"))
            .ok_or("missing UI license")?;
        writeln!(notices, "{name}\n{}", fs::read_to_string(path.path())?)?;
    }
    for (file, name) in [
        ("../src/ui/styles/main.css", "ui.css"),
        ("../src/assets/veil-icon.png", "icon.png"),
        ("ui/index.html", "index.html"),
    ] {
        fs::copy(file, out.join(name))?;
    }
    Ok(())
}
