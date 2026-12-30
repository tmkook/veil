use super::save;
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};
use uuid::Uuid;

fn read(binary: &str, args: &[&str]) -> String {
    let mut cmd = Command::new(binary);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.args(args)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().into())
        .unwrap_or_default()
}
fn derive(raw: &str) -> Option<Uuid> {
    let hw = Uuid::try_parse(raw.trim()).ok()?;
    if hw.is_nil() || hw.is_max() {
        return None;
    }
    let digest = Sha256::digest(format!("local.veil.desktop/device/v1\0{}", hw.simple()));
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = bytes[6] & 15 | 128;
    bytes[8] = bytes[8] & 63 | 128;
    Some(Uuid::from_bytes(bytes))
}
pub fn identity(root: &Path) -> Result<(String, String, &'static str), String> {
    let (name, os, model, serial) = if cfg!(target_os = "macos") {
        let info = read("/usr/sbin/ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"]);
        let serial = info
            .lines()
            .find(|s| s.contains("\"IOPlatformUUID\""))
            .and_then(|s| s.split('"').nth(3))
            .unwrap_or_default();
        (
            read("/usr/sbin/scutil", &["--get", "ComputerName"]),
            "macOS",
            read("/usr/sbin/sysctl", &["-n", "hw.model"]),
            serial.to_string(),
        )
    } else if cfg!(windows) {
        let data = read(
            "powershell.exe",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_ComputerSystemProduct | Select-Object -First 1 UUID,Name | ConvertTo-Json -Compress",
            ],
        );
        let v: serde_json::Value = serde_json::from_str(&data).unwrap_or_default();
        (
            std::env::var("COMPUTERNAME").unwrap_or_default(),
            "Windows",
            v["Name"].as_str().unwrap_or("").into(),
            v["UUID"].as_str().unwrap_or("").into(),
        )
    } else {
        (
            read("hostname", &[]),
            "Linux",
            String::new(),
            fs::read_to_string("/etc/machine-id").unwrap_or_default(),
        )
    };
    let model = if model.is_empty() {
        std::env::consts::ARCH
    } else {
        &model
    };
    let name = if name.is_empty() { "Veil" } else { &name };
    let name = format!(
        "{}-{os}-{}",
        name.chars().take(58).collect::<String>(),
        model.chars().take(58).collect::<String>()
    );
    let file = root.join("device-id");
    let previous = fs::read_to_string(&file).ok();
    let (identity, source) = if let Some(id) = derive(&serial) {
        (id, "system")
    } else if let Some(s) = &previous {
        let id = Uuid::parse_str(s.trim()).map_err(|_| "invalid_device_id")?;
        (
            id,
            if id.get_version_num() == 8 {
                "cached"
            } else {
                "local"
            },
        )
    } else {
        (Uuid::new_v4(), "local")
    };
    let id = identity.to_string();
    if previous.as_ref() != Some(&id) {
        save(&file, id.as_bytes())?;
    }
    Ok((name, id, source))
}
