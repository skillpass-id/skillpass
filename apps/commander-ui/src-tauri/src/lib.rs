use std::sync::Mutex;

use filepass_daemon::{DaemonConfig, DaemonHandle, generate_session_token, start_daemon};
use serde::Serialize;
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};

#[derive(Clone, Serialize)]
struct DaemonConnectionDto {
    url: String,
    token: String,
}

struct DaemonState {
    conn: DaemonConnectionDto,
    _handle: Mutex<Option<DaemonHandle>>,
}

#[tauri::command]
fn get_daemon_connection(state: State<'_, DaemonState>) -> DaemonConnectionDto {
    state.conn.clone()
}

#[tauri::command]
fn open_app_window(app: tauri::AppHandle, app_id: String, title: String) -> Result<(), String> {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");

    let handle = rt
        .block_on(async {
            start_daemon(DaemonConfig {
                bind_addr: "127.0.0.1:0".to_string(),
                token: generate_session_token(),
                static_dir: None,
                enable_sync: true,
                ..DaemonConfig::default()
            })
            .await
        })
        .expect("failed to start embedded filepass-daemon");

    let conn = DaemonConnectionDto {
        url: handle.url.clone(),
        token: handle.token.clone(),
    };

    let _rt_guard = rt.enter();

    tauri::Builder::default()
        .manage(DaemonState {
            conn,
            _handle: Mutex::new(Some(handle)),
        })
        .invoke_handler(tauri::generate_handler![get_daemon_connection, open_app_window])
        .run(tauri::generate_context!())
        .expect("error while running SkillPass Desktop");
}
