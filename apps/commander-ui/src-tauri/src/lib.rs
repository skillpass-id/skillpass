#[cfg(not(mobile))]
mod autostart;

#[cfg(not(mobile))]
use std::path::Path;
use std::sync::Mutex;

use filepass_daemon::{
    DaemonConfig, DaemonHandle, DaemonTrayControl, generate_session_token, start_daemon,
};
use serde::Serialize;
#[cfg(not(mobile))]
use tauri::Emitter;
use tauri::{Manager, State};

#[derive(Clone, Serialize)]
struct DaemonConnectionDto {
    url: String,
    token: String,
}

#[derive(Clone, Serialize)]
struct DaemonProxyResponse {
    status: u16,
    body: String,
}

#[cfg(not(mobile))]
#[derive(Clone, Serialize)]
struct TrayNavigatePayload {
    app: Option<String>,
    #[serde(rename = "vaultTab")]
    vault_tab: Option<String>,
    #[serde(rename = "settingsTab")]
    settings_tab: Option<String>,
}

struct DaemonState {
    conn: DaemonConnectionDto,
    #[allow(dead_code)]
    handle: Mutex<Option<DaemonHandle>>,
    #[allow(dead_code)]
    tray: DaemonTrayControl,
    #[allow(dead_code)]
    rt: tokio::runtime::Runtime,
}

#[tauri::command]
fn get_daemon_connection(state: State<'_, DaemonState>) -> DaemonConnectionDto {
    state.conn.clone()
}

#[tauri::command]
async fn daemon_api_proxy(
    state: State<'_, DaemonState>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<DaemonProxyResponse, String> {
    let url = state.conn.url.clone();
    let token = state.conn.token.clone();
    let (status, resp_body) =
        filepass_daemon::proxy_local_api(&url, &token, &method, &path, body).await?;
    Ok(DaemonProxyResponse {
        status,
        body: resp_body,
    })
}

#[cfg(not(mobile))]
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[cfg(not(mobile))]
fn navigate_in_app(app: &tauri::AppHandle, payload: TrayNavigatePayload) {
    show_main_window(app);
    let _ = app.emit("tray-navigate", payload);
}

#[cfg(not(mobile))]
fn open_folder_in_os(path: &Path) {
    let _ = std::fs::create_dir_all(path);
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(path).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("explorer").arg(path).spawn();
    #[cfg(target_os = "linux")]
    let _ = std::process::Command::new("xdg-open").arg(path).spawn();
}

#[cfg(not(mobile))]
fn build_system_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;

    let version_header = MenuItem::with_id(
        app,
        "header_version",
        format!("SkillPass Space — v{}", env!("CARGO_PKG_VERSION")),
        false,
        None::<&str>,
    )?;
    let open_space = MenuItem::with_id(
        app,
        "open_space",
        "SkillPass Space megnyitása",
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;

    let nav_filepass = MenuItem::with_id(
        app,
        "nav_filepass",
        "FilePass — Fájlkezelő",
        true,
        None::<&str>,
    )?;
    let nav_sync = MenuItem::with_id(
        app,
        "nav_sync",
        "FilePass Sync — Állapot és gépek",
        true,
        None::<&str>,
    )?;
    let sync_now = MenuItem::with_id(
        app,
        "sync_now",
        "FilePass Sync — Szinkronizálás most",
        true,
        None::<&str>,
    )?;
    let sync_pause = MenuItem::with_id(
        app,
        "sync_pause",
        "FilePass Sync — Szüneteltetés / Folytatás",
        true,
        None::<&str>,
    )?;
    let open_sync_folder = MenuItem::with_id(
        app,
        "open_sync_folder",
        "FilePass mappa megnyitása",
        true,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let nav_vault = MenuItem::with_id(
        app,
        "nav_vault",
        "Vault & 3-2-1 Katalógus",
        true,
        None::<&str>,
    )?;
    let nav_drives = MenuItem::with_id(
        app,
        "nav_drives",
        "DrivePass — Meghajtókezelő & Leltár",
        true,
        None::<&str>,
    )?;
    let nav_skillpass_id = MenuItem::with_id(
        app,
        "nav_skillpass_id",
        "SkillPass.ID Belépés / Fiók",
        true,
        None::<&str>,
    )?;
    let nav_talkpass = MenuItem::with_id(app, "nav_talkpass", "TalkPass", true, None::<&str>)?;
    let nav_nodepass = MenuItem::with_id(app, "nav_nodepass", "NodePass", true, None::<&str>)?;
    let nav_screenpass = MenuItem::with_id(
        app,
        "nav_screenpass",
        "ScreenPass — Képernyőfotó & Videó",
        true,
        None::<&str>,
    )?;
    let nav_clippass = MenuItem::with_id(
        app,
        "nav_clippass",
        "ClipPass — Okos Vágólap & Promptok",
        true,
        None::<&str>,
    )?;
    let sep3 = PredefinedMenuItem::separator(app)?;

    let open_settings = MenuItem::with_id(
        app,
        "open_settings",
        "Beállítások és frissítés",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "quit",
        "Kilépés a SkillPass Space-ből",
        true,
        None::<&str>,
    )?;

    let menu = Menu::with_items(
        app,
        &[
            &version_header,
            &open_space,
            &sep1,
            &nav_filepass,
            &nav_sync,
            &sync_now,
            &sync_pause,
            &open_sync_folder,
            &sep2,
            &nav_vault,
            &nav_drives,
            &nav_skillpass_id,
            &nav_talkpass,
            &nav_nodepass,
            &nav_screenpass,
            &nav_clippass,
            &sep3,
            &open_settings,
            &quit,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let tray_builder = {
        let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;
        TrayIconBuilder::with_id("skillpass-space-tray").icon_templated(tray_icon)
    };
    #[cfg(not(target_os = "macos"))]
    let tray_builder = {
        let tray_icon =
            tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon-white.png"))?;
        TrayIconBuilder::with_id("skillpass-space-tray").icon(tray_icon)
    };

    let tray_builder = tray_builder
        .tooltip("SkillPass Space")
        .menu(&menu)
        .show_menu_on_left_click(true);

    tray_builder
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "open_space" => show_main_window(app),
                "nav_filepass" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("filepass".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "nav_sync" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("sync".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "sync_now" => {
                    let st = app.state::<DaemonState>();
                    let tray = st.tray.clone();
                    st.rt.spawn(async move {
                        let _ = tray.sync_now().await;
                    });
                }
                "sync_pause" => {
                    let st = app.state::<DaemonState>();
                    let tray = st.tray.clone();
                    st.rt.spawn(async move {
                        let _ = tray.sync_toggle_pause().await;
                    });
                }
                "open_sync_folder" => {
                    let st = app.state::<DaemonState>();
                    let tray = st.tray.clone();
                    let folder = st
                        .rt
                        .block_on(async move { tray.sync_folder_path().await })
                        .unwrap_or_else(|| {
                            let home = std::env::var_os("HOME")
                                .or_else(|| std::env::var_os("USERPROFILE"))
                                .map(std::path::PathBuf::from)
                                .unwrap_or_else(|| std::path::PathBuf::from("."));
                            home.join("FilePass")
                        });
                    open_folder_in_os(&folder);
                }
                "nav_vault" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("vault".to_string()),
                        vault_tab: Some("catalog".to_string()),
                        settings_tab: None,
                    },
                ),
                "nav_drives" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("drives".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "nav_skillpass_id" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("vault".to_string()),
                        vault_tab: Some("skillpass".to_string()),
                        settings_tab: None,
                    },
                ),
                "nav_talkpass" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("talkpass".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "nav_nodepass" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("nodepass".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "nav_screenpass" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("screenpass".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "nav_clippass" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: Some("clippass".to_string()),
                        vault_tab: None,
                        settings_tab: None,
                    },
                ),
                "open_settings" => navigate_in_app(
                    app,
                    TrayNavigatePayload {
                        app: None,
                        vault_tab: None,
                        settings_tab: Some("general".to_string()),
                    },
                ),
                "quit" => {
                    let st = app.state::<DaemonState>();
                    if let Ok(mut guard) = st.handle.lock()
                        && let Some(mut handle) = guard.take()
                    {
                        handle.shutdown();
                    }
                    app.exit(0);
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg(not(mobile))]
#[tauri::command]
fn open_app_window(app: tauri::AppHandle, app_id: String, title: String) -> Result<(), String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let clean_id: String = app_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean_id.is_empty() {
        return Err("Invalid app_id".into());
    }
    let label = format!("app-{clean_id}");
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let url = WebviewUrl::App(format!("index.html?app={clean_id}").into());
    WebviewWindowBuilder::new(&app, &label, url)
        .title(title)
        .inner_size(1120.0, 740.0)
        .min_inner_size(760.0, 520.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
fn open_app_window(_app: tauri::AppHandle, _app_id: String, _title: String) -> Result<(), String> {
    Ok(())
}

#[cfg(not(mobile))]
#[tauri::command]
fn open_note_window(
    app: tauri::AppHandle,
    note_id: String,
    title: String,
) -> Result<(), String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let clean_id: String = note_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean_id.is_empty() {
        return Err("Invalid note_id".into());
    }
    let label = format!("note-{clean_id}");
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let win_title = if title.trim().is_empty() {
        "NotesPass — Jegyzet".to_string()
    } else {
        format!("{} — NotesPass", title.trim())
    };
    let url = WebviewUrl::App(format!("index.html?app=notespass&note={clean_id}").into());
    WebviewWindowBuilder::new(&app, &label, url)
        .title(win_title)
        .inner_size(680.0, 640.0)
        .min_inner_size(400.0, 380.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
fn open_note_window(
    _app: tauri::AppHandle,
    _note_id: String,
    _title: String,
) -> Result<(), String> {
    Ok(())
}

#[cfg(not(mobile))]
#[tauri::command]
fn get_autostart_enabled() -> Option<bool> {
    Some(autostart::is_enabled())
}

#[cfg(mobile)]
#[tauri::command]
fn get_autostart_enabled() -> Option<bool> {
    None
}

#[cfg(not(mobile))]
#[tauri::command]
fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    autostart::set_enabled(&app, enabled)
}

#[cfg(mobile)]
#[tauri::command]
fn set_autostart_enabled(_app: tauri::AppHandle, _enabled: bool) -> Result<bool, String> {
    Err("Unsupported on mobile".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            #[allow(unused_mut)]
            let mut cfg = DaemonConfig {
                bind_addr: "127.0.0.1:0".to_string(),
                token: generate_session_token(),
                static_dir: None,
                enable_sync: true,
                ..DaemonConfig::default()
            };

            #[cfg(mobile)]
            if let Ok(data_dir) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(&data_dir);
                let mobile_home = data_dir.join("SkillPassFiles");
                let _ = std::fs::create_dir_all(&mobile_home);
                if std::env::var_os("FILEPASS_MOBILE_HOME").is_none() {
                    // SAFETY: invoked once during Tauri setup before spawning the async runtime.
                    unsafe { std::env::set_var("FILEPASS_MOBILE_HOME", &mobile_home) };
                }
                if std::env::var_os("HOME").is_none() {
                    // SAFETY: invoked once during Tauri setup before spawning the async runtime.
                    unsafe { std::env::set_var("HOME", &mobile_home) };
                }
                cfg.locales_dir = data_dir.join("locales");
                cfg.workspaces_dir = data_dir.join("workspaces");
                cfg.vault_dir = data_dir.join("vault");
                cfg.snapshots_dir = data_dir.join("snapshots");
                if std::env::var_os("FILEPASS_CONFIG_DIR").is_none() {
                    let sync_cfg = data_dir.join("filepass-sync");
                    // SAFETY: invoked once during Tauri setup before spawning the async runtime.
                    unsafe { std::env::set_var("FILEPASS_CONFIG_DIR", &sync_cfg) };
                }
            }

            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("tokio runtime");

            let handle = rt
                .block_on(async { start_daemon(cfg).await })
                .expect("failed to start embedded skillpass-daemon");

            let conn = DaemonConnectionDto {
                url: handle.url.clone(),
                token: handle.token.clone(),
            };
            let tray = handle.tray_control();

            app.manage(DaemonState {
                conn,
                handle: Mutex::new(Some(handle)),
                tray,
                rt,
            });

            #[cfg(not(mobile))]
            {
                build_system_tray(app)?;
                autostart::ensure_default_enabled(app.handle());
                if std::env::args().any(|a| a == "--autostart")
                    && let Some(win) = app.get_webview_window("main")
                {
                    let _ = win.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(not(mobile))]
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_daemon_connection,
            daemon_api_proxy,
            open_app_window,
            open_note_window,
            get_autostart_enabled,
            set_autostart_enabled
        ])
        .build(tauri::generate_context!())
        .expect("error while building SkillPass Space");

    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = _event
            && !has_visible_windows
        {
            show_main_window(_app_handle);
        }
    });
}
