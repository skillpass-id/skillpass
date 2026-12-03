use std::sync::Mutex;

use filepass_daemon::{DaemonConfig, DaemonHandle, generate_session_token, start_daemon};
use serde::Serialize;
use tauri::{Manager, State};

#[derive(Clone, Serialize)]
struct DaemonConnectionDto {
    url: String,
    token: String,
}

struct DaemonState {
    conn: DaemonConnectionDto,
    _handle: Mutex<Option<DaemonHandle>>,
    _rt: tokio::runtime::Runtime,
}

#[tauri::command]
fn get_daemon_connection(state: State<'_, DaemonState>) -> DaemonConnectionDto {
    state.conn.clone()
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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

            app.manage(DaemonState {
                conn,
                _handle: Mutex::new(Some(handle)),
                _rt: rt,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_daemon_connection, open_app_window])
        .run(tauri::generate_context!())
        .expect("error while running SkillPass");
}
