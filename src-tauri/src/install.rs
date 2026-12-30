//! Installer-only checks. Normal launches do not run a preflight.
use crate::{Store, store};
use std::{fs, path::Path};

// Keep these exit codes in sync with nsis/windows-trust.nsh.
pub const STORAGE: i32 = 21;
pub const PROFILE: i32 = 22;
pub const WEBVIEW: i32 = 23;
pub const TIMEOUT: i32 = 24;
pub const RENDER: i32 = 25;

pub fn verifying() -> bool {
    std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--verify-install"))
}

fn writable(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let file = dir.join(format!(".veil-install-{}", uuid::Uuid::new_v4()));
    // Exercise the same atomic replace operation as ordinary profile writes.
    store::save(&file, b"Veil").map_err(std::io::Error::other)?;
    let result = fs::read(&file);
    fs::remove_file(&file)?;
    if result? != b"Veil" {
        return Err(std::io::Error::other("storage readback failed"));
    }
    Ok(())
}

pub fn check(root: &Path) -> Result<Store, i32> {
    for path in [root.to_owned(), root.join("engines"), std::env::temp_dir()] {
        writable(&path).map_err(|_| STORAGE)?;
    }
    let store = Store::load(root.to_owned()).map_err(|_| PROFILE)?;
    if store.remote.view(false)["deviceId"]
        .as_str()
        .is_none_or(str::is_empty)
    {
        return Err(PROFILE);
    }
    Ok(store)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn storage_check_creates_missing_directories_and_preserves_files() {
        let path = std::env::temp_dir().join(format!("veil-test-{}", uuid::Uuid::new_v4()));
        writable(&path).unwrap();
        assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
        let file = path.join("existing");
        fs::write(&file, b"keep").unwrap();
        assert!(matches!(check(&file), Err(STORAGE)));
        assert_eq!(fs::read(&file).unwrap(), b"keep");
        fs::remove_file(file).unwrap();
        fs::remove_dir(path).unwrap();
    }
}
