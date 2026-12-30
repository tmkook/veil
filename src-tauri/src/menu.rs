use tauri::{App, AppHandle, Manager, WebviewWindow, menu::MenuBuilder, tray::TrayIconBuilder};

const TRAY_ID: &str = "veil";

pub fn show_main(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized()? {
            window.unminimize()?;
        }
        window.show()?;
        window.set_focus()?;
    }
    Ok(())
}

fn handle_action(app: &AppHandle, id: &str) -> tauri::Result<()> {
    match id {
        "quit-veil" => app.exit(0),
        "new-profile" | "close-all" | "open-settings" => {
            if id != "close-all" {
                show_main(app)?;
            }
            if let Some(window) = app.get_webview_window("main") {
                window.eval(format!(
                    "window.dispatchEvent(new CustomEvent('veil:menu',{{detail:'{id}'}}))"
                ))?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn setup_tray(app: &App) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("new-profile", "新建窗口")
        .text("close-all", "关闭全部")
        .text("open-settings", "应用设置")
        .text("quit-veil", "强制退出")
        .build()?;
    let icon = app.default_window_icon().cloned().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "Missing Veil application icon",
        )
    })?;
    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Veil")
        .menu(&menu);
    #[cfg(windows)]
    let tray = tray
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                let _ = show_main(tray.app_handle());
            }
        });
    tray.build(app)?;
    Ok(())
}

pub fn setup(app: &App) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    setup_shortcuts(app.handle().clone());
    app.on_menu_event(|app, event| {
        if let Err(error) = handle_action(app, event.id().as_ref()) {
            eprintln!("Veil menu: {error}");
        }
    });
    // Keep normal close behavior if the OS has no usable notification area.
    if let Err(error) = setup_tray(app) {
        eprintln!("Veil tray: {error}");
    }
    Ok(())
}

pub fn close_to_tray(window: &tauri::Window) -> bool {
    window.label() == "main"
        && window.app_handle().tray_by_id(TRAY_ID).is_some()
        && window.hide().is_ok()
}

#[tauri::command]
pub async fn check_tray(window: WebviewWindow) -> Result<(), String> {
    if !crate::smoke_test() {
        return Err("Smoke mode required".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        if app.menu().is_some() || window.menu().is_some() {
            return Err("Unexpected window menu".to_string());
        }
        if app.tray_by_id(TRAY_ID).is_none() {
            return Err("Tray missing".to_string());
        }
        window.close().map_err(|e| e.to_string())?;
        for _ in 0..100 {
            std::thread::sleep(std::time::Duration::from_millis(25));
            if !window.is_visible().map_err(|e| e.to_string())? {
                handle_action(app, "open-settings").map_err(|e| e.to_string())?;
                if window.is_visible().map_err(|e| e.to_string())? {
                    println!("Tray registered, main window hidden and restored");
                    return Ok(());
                }
                break;
            }
        }
        Err("Close-to-tray or restore failed".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// AppKit normally routes Command shortcuts through the main menu. Use a
// process-local key-down monitor so editing still targets the first responder.
#[cfg(target_os = "macos")]
fn setup_shortcuts(app: AppHandle) {
    use block2::RcBlock;
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::{NSApplication, NSEvent, NSEventMask, NSEventModifierFlags as Flags};
    use std::ptr::{NonNull, null_mut};

    let block = RcBlock::new(move |event: NonNull<NSEvent>| {
        let pass = event.as_ptr();
        // SAFETY: AppKit supplies a live event for the duration of this callback.
        let e = unsafe { event.as_ref() };
        let flags = e.modifierFlags();
        if !flags.contains(Flags::Command) || flags.intersects(Flags::Control | Flags::Option) {
            return pass;
        }
        let Some(key) = e.charactersIgnoringModifiers() else {
            return pass;
        };
        let action = match (
            key.to_string().to_ascii_lowercase().as_str(),
            flags.contains(Flags::Shift),
        ) {
            ("a", false) => sel!(selectAll:),
            ("c", false) => sel!(copy:),
            ("x", false) => sel!(cut:),
            ("v", false) => sel!(paste:),
            ("z", false) => sel!(undo:),
            ("z", true) => sel!(redo:),
            ("w", false) => sel!(performClose:),
            ("q", false) => sel!(terminate:),
            ("," | "n", false) => {
                let id = if key.to_string() == "," {
                    "open-settings"
                } else {
                    "new-profile"
                };
                let _ = handle_action(&app, id);
                return null_mut();
            }
            _ => return pass,
        };
        let Some(mtm) = MainThreadMarker::new() else {
            return pass;
        };
        // SAFETY: All selectors above are single-sender AppKit actions.
        if unsafe { NSApplication::sharedApplication(mtm).sendAction_to_from(action, None, None) } {
            null_mut()
        } else {
            pass
        }
    });
    // SAFETY: AppKit copies the block and calls it on the main thread. This
    // single monitor lives for the lifetime of the desktop application.
    unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &block);
    }
}
