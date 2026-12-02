use std::sync::Mutex;

use filepass_daemon::{DaemonConfig, DaemonHandle, generate_session_token, start_daemon};
use serde::Serialize;
use tauri::State;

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
        .invoke_handler(tauri::generate_handler![get_daemon_connection])
        .run(tauri::generate_context!())
        .expect("error while running FilePass Commander");
}
