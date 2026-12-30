#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod diagnostics;
mod engines;
mod install;
mod ipc;
mod logic;
mod menu;
mod remote;
mod scripts;
mod sessions;
mod store;
mod tasks;
mod updates;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use store::{Response, Store};
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt;

#[derive(Clone)]
struct Backend(Arc<Mutex<Store>>);
#[tauri::command]
fn login(app: tauri::AppHandle, command: String) -> Result<Value, String> {
    let manager = app.autolaunch();
    match command.as_str() {
        "enable" => manager.enable(),
        "disable" => manager.disable(),
        "status" => Ok(()),
        _ => return Err("invalid-command".into()),
    }
    .map_err(|e| e.to_string())?;
    Ok(
        json!({"supported":true,"enabled":manager.is_enabled().map_err(|e|e.to_string())?,"requiresApproval":false,"failed":false}),
    )
}
#[tauri::command]
fn ready(app: tauri::AppHandle, error: Option<String>) {
    if let Some(ref message) = error {
        eprintln!("WebView error: {message}")
    } else {
        println!("Veil UI and settings ready")
    }
    if install::verifying() {
        app.exit(if error.is_some() { install::RENDER } else { 0 });
    } else if std::env::args().any(|a| a == "--smoke-test") {
        app.exit(i32::from(error.is_some()))
    }
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("--script-worker") {
        return scripts::worker();
    }
    let verify = install::verifying();
    if smoke_test() || verify {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(25));
            std::process::exit(if verify { install::TIMEOUT } else { 2 });
        });
    }
    let mut context = tauri::generate_context!();
    if verify {
        for window in &mut context.config_mut().app.windows {
            window.visible = false;
            window.focus = false;
            window.skip_taskbar = true;
        }
    }
    let built = tauri::Builder::default()
        .enable_macos_default_menu(false)
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .setup(move |app| {
            if !verify {
                menu::setup(app)?;
            }
            let root = if let Some(path) = std::env::var_os("VEIL_DATA_DIR") {
                std::path::PathBuf::from(path)
            } else {
                app.path().app_local_data_dir()?
            };
            let store = if verify {
                install::check(&root).unwrap_or_else(|code| std::process::exit(code))
            } else {
                Store::load(root).map_err(std::io::Error::other)?
            };
            let backend = Backend(Arc::new(Mutex::new(store)));
            if !verify {
                tasks::watch(&backend);
                remote::start(&backend);
            }
            app.manage(backend);
            if !verify && !smoke_test() {
                updates::start(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && menu::close_to_tray(window)
            {
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            ipc::request,
            menu::check_tray,
            login,
            ready,
            smoke_test,
            open_project
        ])
        .build(context);
    if verify && built.is_err() {
        std::process::exit(install::WEBVIEW);
    }
    built.expect("Veil startup failed").run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } = event
        {
            let _ = menu::show_main(app);
        }
        if matches!(event, tauri::RunEvent::Exit) {
            app.state::<Backend>().0.lock().unwrap().tasks.shutdown();
            let _ = sessions::close_all(app.state::<Backend>().inner());
        }
    });
}

#[cfg(test)]
mod tests;

#[tauri::command]
fn smoke_test() -> bool {
    std::env::args().any(|arg| arg == "--smoke-test") && std::env::var_os("VEIL_DATA_DIR").is_some()
}

#[tauri::command]
fn open_project(url: String) -> Result<(), String> {
    let path = url
        .strip_prefix("https://github.com/tmkook/veil")
        .ok_or("invalid-project-url")?;
    if !matches!(path, "" | "/issues" | "/discussions")
        && !path.strip_prefix("/releases/tag/v").is_some_and(|v| {
            v.split('.').count() == 3
                && v.split('.')
                    .all(|s| s.parse::<u64>().is_ok() && s.bytes().all(|b| b.is_ascii_digit()))
        })
    {
        return Err("invalid-project-url".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(windows)]
    let mut cmd = {
        let mut cmd = std::process::Command::new("rundll32.exe");
        cmd.arg("url.dll,FileProtocolHandler");
        cmd
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    let mut child = cmd.arg(url).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
