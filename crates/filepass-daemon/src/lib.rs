use std::collections::BTreeMap;
use std::fs;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Result;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, Request, State};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use filepass_core::{CreateTransferRequest, TransferItemStatus, TransferJobStatus, VfsUri};
use filepass_transfer::TransferManager;
use filepass_vfs::{ArchiveVfsProvider, VfsRouter, list_volumes};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};

#[derive(Debug, Clone)]
pub struct DaemonConfig {
    pub bind_addr: String,
    pub token: String,
    pub static_dir: Option<PathBuf>,
    pub locales_dir: PathBuf,
}

pub fn default_locales_dir() -> PathBuf {
    if let Ok(override_dir) = std::env::var("FILEPASS2_CONFIG_DIR")
        && !override_dir.trim().is_empty()
    {
        return PathBuf::from(override_dir).join("locales");
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".config").join("filepass2").join("locales")
}

impl Default for DaemonConfig {
    fn default() -> Self {
        Self {
            bind_addr: "127.0.0.1:47832".to_string(),
            token: generate_session_token(),
            static_dir: None,
            locales_dir: default_locales_dir(),
        }
    }
}

pub fn generate_session_token() -> String {
    let mut bytes = [0u8; 24];
    rand::rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub struct DaemonHandle {
    pub addr: SocketAddr,
    pub url: String,
    pub token: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl DaemonHandle {
    pub fn shutdown(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

#[derive(Clone)]
struct AppState {
    token: Arc<String>,
    transfers: TransferManager,
    locales_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomLocale {
    pub code: String,
    pub name: String,
    pub strings: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct UpsertLocaleReq {
    name: String,
    strings: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct UriQuery {
    uri: String,
}

#[derive(Deserialize)]
struct MkdirReq {
    parent_uri: String,
    name: String,
}

#[derive(Deserialize)]
struct RenameReq {
    uri: String,
    new_name: String,
}

#[derive(Deserialize)]
struct DeleteReq {
    uris: Vec<String>,
}

#[derive(Deserialize)]
struct PackZipReq {
    sources: Vec<String>,
    dest_zip_uri: String,
}

#[derive(Deserialize)]
struct UnpackArchiveReq {
    archive_uri: String,
    dest_dir_uri: String,
}

#[derive(Serialize)]
struct ErrorBody {
    ok: bool,
    error: String,
}

fn api_err(status: StatusCode, err: impl std::fmt::Display) -> Response {
    (
        status,
        Json(ErrorBody {
            ok: false,
            error: err.to_string(),
        }),
    )
        .into_response()
}

async fn auth_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    if req.method() == Method::OPTIONS {
        return next.run(req).await;
    }

    let expected = state.token.as_str();
    if expected.is_empty() {
        return next.run(req).await;
    }

    let header_tok = req
        .headers()
        .get("x-filepass-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim);

    let query_tok = req.uri().query().and_then(|q| {
        q.split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "token")
            .map(|(_, v)| v)
    });

    if header_tok == Some(expected) || query_tok == Some(expected) {
        next.run(req).await
    } else {
        (StatusCode::UNAUTHORIZED, "Unauthorized").into_response()
    }
}

pub fn build_router(token: String, static_dir: Option<PathBuf>, locales_dir: PathBuf) -> Router {
    let state = AppState {
        token: Arc::new(token),
        transfers: TransferManager::new(),
        locales_dir,
    };

    let protected = Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/diagnostics", get(diagnostics_handler))
        .route("/api/i18n/locales", get(list_locales_handler))
        .route(
            "/api/i18n/locales/{code}",
            axum::routing::put(upsert_locale_handler).delete(delete_locale_handler),
        )
        .route("/api/volumes", get(volumes_handler))
        .route("/api/vfs/list", get(vfs_list_handler))
        .route("/api/vfs/preview", get(vfs_preview_handler))
        .route("/api/vfs/mkdir", post(vfs_mkdir_handler))
        .route("/api/vfs/rename", post(vfs_rename_handler))
        .route("/api/vfs/delete", post(vfs_delete_handler))
        .route("/api/archive/pack", post(archive_pack_handler))
        .route("/api/archive/unpack", post(archive_unpack_handler))
        .route("/api/transfers", get(list_transfers_handler).post(create_transfer_handler))
        .route("/api/transfers/{id}/pause", post(pause_transfer_handler))
        .route("/api/transfers/{id}/resume", post(resume_transfer_handler))
        .route("/api/transfers/{id}/cancel", post(cancel_transfer_handler))
        .route("/api/transfers/{id}/retry-failed", post(retry_failed_handler))
        .route("/ws", get(ws_handler))
        .route_layer(middleware::from_fn_with_state(state.clone(), auth_middleware))
        .with_state(state);

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::HeaderName::from_static("x-filepass-token"),
        ])
        .expose_headers([HeaderValue::from_static("content-type")
            .to_str()
            .unwrap()
            .parse::<axum::http::HeaderName>()
            .unwrap()]);

    let mut app = protected.layer(cors);
    if let Some(dir) = static_dir {
        if dir.is_dir() {
            let index = dir.join("index.html");
            app = app.fallback_service(ServeDir::new(&dir).fallback(ServeFile::new(index)));
        }
    }
    app
}

pub async fn start_daemon(cfg: DaemonConfig) -> Result<DaemonHandle> {
    let listener = TcpListener::bind(&cfg.bind_addr).await?;
    let addr = listener.local_addr()?;
    let url = format!("http://127.0.0.1:{}", addr.port());
    let token = cfg.token.clone();
    let app = build_router(cfg.token, cfg.static_dir, cfg.locales_dir);

    let (shutdown_tx, shutdown_rx) = oneshot::channel();
    tokio::spawn(async move {
        let server = axum::serve(listener, app).with_graceful_shutdown(async {
            let _ = shutdown_rx.await;
        });
        if let Err(e) = server.await {
            tracing::error!("Daemon HTTP server error: {e}");
        }
    });

    Ok(DaemonHandle {
        addr,
        url,
        token,
        shutdown_tx: Some(shutdown_tx),
    })
}

async fn health_handler() -> impl IntoResponse {
    Json(serde_json::json!({
        "ok": true,
        "version": env!("CARGO_PKG_VERSION"),
        "engine": "filepass-daemon"
    }))
}

async fn diagnostics_handler(State(state): State<AppState>) -> impl IntoResponse {
    let jobs = state.transfers.list_jobs().await;
    let active_jobs = jobs
        .iter()
        .filter(|j| {
            matches!(
                j.status,
                TransferJobStatus::Queued | TransferJobStatus::Running | TransferJobStatus::Paused
            )
        })
        .count();
    let recent_errors: Vec<serde_json::Value> = jobs
        .iter()
        .flat_map(|j| {
            j.items.iter().filter_map(move |it| {
                if it.status == TransferItemStatus::Failed {
                    Some(serde_json::json!({
                        "job_id": j.id,
                        "source_path": it.source_path,
                        "error": it.error,
                    }))
                } else {
                    None
                }
            })
        })
        .take(30)
        .collect();

    Json(serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "total_jobs": jobs.len(),
        "active_jobs": active_jobs,
        "locales_dir": state.locales_dir.display().to_string(),
        "recent_errors": recent_errors,
    }))
}

fn validate_locale_code(code: &str) -> Result<String> {
    let clean = code.trim();
    if clean.len() < 2
        || clean.len() > 16
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        anyhow::bail!("Invalid locale code '{code}' (expected 2-16 alphanumeric/-/_ chars)");
    }
    Ok(clean.to_ascii_lowercase())
}

async fn list_locales_handler(State(state): State<AppState>) -> Response {
    let dir = state.locales_dir.clone();
    match tokio::task::spawn_blocking(move || -> Result<Vec<CustomLocale>> {
        let mut out = Vec::new();
        if !dir.exists() {
            return Ok(out);
        }
        for entry in fs::read_dir(&dir)?.filter_map(Result::ok) {
            let p = entry.path();
            if p.extension().and_then(|s| s.to_str()) == Some("json")
                && let Ok(raw) = fs::read_to_string(&p)
                && let Ok(loc) = serde_json::from_str::<CustomLocale>(&raw)
            {
                out.push(loc);
            }
        }
        out.sort_by(|a, b| a.code.cmp(&b.code));
        Ok(out)
    })
    .await
    {
        Ok(Ok(list)) => Json(list).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn upsert_locale_handler(
    State(state): State<AppState>,
    AxumPath(code): AxumPath<String>,
    Json(req): Json<UpsertLocaleReq>,
) -> Response {
    let Ok(clean_code) = validate_locale_code(&code) else {
        return api_err(StatusCode::BAD_REQUEST, "Invalid locale code");
    };
    let name = if req.name.trim().is_empty() {
        clean_code.to_uppercase()
    } else {
        req.name.trim().to_string()
    };
    let locale = CustomLocale {
        code: clean_code.clone(),
        name,
        strings: req.strings,
    };
    let dir = state.locales_dir.clone();
    match tokio::task::spawn_blocking(move || -> Result<CustomLocale> {
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{clean_code}.json"));
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&locale)?)?;
        fs::rename(&tmp, &path)?;
        Ok(locale)
    })
    .await
    {
        Ok(Ok(saved)) => Json(saved).into_response(),
        Ok(Err(e)) => api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn delete_locale_handler(
    State(state): State<AppState>,
    AxumPath(code): AxumPath<String>,
) -> Response {
    let Ok(clean_code) = validate_locale_code(&code) else {
        return api_err(StatusCode::BAD_REQUEST, "Invalid locale code");
    };
    let path = state.locales_dir.join(format!("{clean_code}.json"));
    if let Err(e) = fs::remove_file(&path)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        return api_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn volumes_handler() -> impl IntoResponse {
    let vols = tokio::task::spawn_blocking(list_volumes)
        .await
        .unwrap_or_default();
    Json(vols)
}

async fn vfs_list_handler(Query(q): Query<UriQuery>) -> Response {
    match VfsRouter::list_dir(&q.uri).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn vfs_preview_handler(Query(q): Query<UriQuery>) -> Response {
    match VfsRouter::preview(&q.uri).await {
        Ok(res) => Json(res).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn vfs_mkdir_handler(Json(req): Json<MkdirReq>) -> Response {
    match VfsRouter::mkdir(&req.parent_uri, &req.name).await {
        Ok(uri) => Json(serde_json::json!({ "ok": true, "uri": uri })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn vfs_rename_handler(Json(req): Json<RenameReq>) -> Response {
    match VfsRouter::rename(&req.uri, &req.new_name).await {
        Ok(uri) => Json(serde_json::json!({ "ok": true, "uri": uri })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn vfs_delete_handler(Json(req): Json<DeleteReq>) -> Response {
    match VfsRouter::delete(req.uris).await {
        Ok(deleted) => Json(serde_json::json!({ "ok": true, "deleted": deleted })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn archive_pack_handler(Json(req): Json<PackZipReq>) -> Response {
    let mut src_paths = Vec::with_capacity(req.sources.len());
    for raw in &req.sources {
        let Ok(uri) = VfsUri::parse(raw) else {
            return api_err(StatusCode::BAD_REQUEST, format!("Invalid source URI: {raw}"));
        };
        let Some(p) = uri.as_local_path() else {
            return api_err(StatusCode::BAD_REQUEST, "Archive pack requires local:// sources");
        };
        src_paths.push(p);
    }
    let Ok(dst_uri) = VfsUri::parse(&req.dest_zip_uri) else {
        return api_err(StatusCode::BAD_REQUEST, "Invalid destination zip URI");
    };
    let Some(dst_zip) = dst_uri.as_local_path() else {
        return api_err(StatusCode::BAD_REQUEST, "Archive pack requires local:// destination");
    };

    match tokio::task::spawn_blocking(move || ArchiveVfsProvider::pack_zip(&src_paths, &dst_zip)).await {
        Ok(Ok(count)) => Json(serde_json::json!({ "ok": true, "packed_files": count })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn archive_unpack_handler(Json(req): Json<UnpackArchiveReq>) -> Response {
    let Ok(arch_uri) = VfsUri::parse(&req.archive_uri) else {
        return api_err(StatusCode::BAD_REQUEST, "Invalid archive URI");
    };
    let arch_path = match arch_uri.scheme {
        filepass_core::VfsScheme::Local => arch_uri.as_local_path(),
        filepass_core::VfsScheme::Archive => arch_uri.parse_archive_parts().ok().map(|(p, _)| p),
        _ => None,
    };
    let Some(arch_path) = arch_path else {
        return api_err(StatusCode::BAD_REQUEST, "Unsupported archive URI");
    };
    let Ok(dst_uri) = VfsUri::parse(&req.dest_dir_uri) else {
        return api_err(StatusCode::BAD_REQUEST, "Invalid destination URI");
    };
    let Some(dest_dir) = dst_uri.as_local_path() else {
        return api_err(StatusCode::BAD_REQUEST, "Destination must be local://");
    };

    match tokio::task::spawn_blocking(move || ArchiveVfsProvider::unpack_archive(&arch_path, &dest_dir)).await {
        Ok(Ok(count)) => Json(serde_json::json!({ "ok": true, "unpacked_files": count })).into_response(),
        Ok(Err(e)) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
        Err(e) => api_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn list_transfers_handler(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.transfers.list_jobs().await)
}

async fn create_transfer_handler(
    State(state): State<AppState>,
    Json(req): Json<CreateTransferRequest>,
) -> Response {
    match state.transfers.start_job(req).await {
        Ok(job) => Json(job).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn pause_transfer_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.transfers.pause(&id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn resume_transfer_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.transfers.resume(&id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn cancel_transfer_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.transfers.cancel(&id).await {
        Ok(()) => Json(serde_json::json!({ "ok": true })).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn retry_failed_handler(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.transfers.retry_failed(&id).await {
        Ok(job) => Json(job).into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")),
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(mut socket: WebSocket, state: AppState) {
    let mut rx = state.transfers.subscribe();
    while let Ok(event) = rx.recv().await {
        if let Ok(json) = serde_json::to_string(&event) {
            if socket.send(Message::Text(json.into())).await.is_err() {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    #[tokio::test]
    async fn daemon_enforces_token_and_lists_volumes() {
        let loc_dir = std::env::temp_dir().join(format!("filepass2_loc_{}", std::process::id()));
        let _ = fs::remove_dir_all(&loc_dir);
        let mut handle = start_daemon(DaemonConfig {
            bind_addr: "127.0.0.1:0".to_string(),
            token: "secret-test-token".to_string(),
            static_dir: None,
            locales_dir: loc_dir.clone(),
        })
        .await
        .unwrap();

        let mut s1 = TcpStream::connect(handle.addr).await.unwrap();
        s1.write_all(b"GET /api/volumes HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut out1 = Vec::new();
        s1.read_to_end(&mut out1).await.unwrap();
        assert!(String::from_utf8_lossy(&out1).starts_with("HTTP/1.1 401"));

        let mut s2 = TcpStream::connect(handle.addr).await.unwrap();
        s2.write_all(
            b"GET /api/volumes HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FilePass-Token: secret-test-token\r\nConnection: close\r\n\r\n",
        )
        .await
        .unwrap();
        let mut out2 = Vec::new();
        s2.read_to_end(&mut out2).await.unwrap();
        let resp2 = String::from_utf8_lossy(&out2);
        assert!(resp2.starts_with("HTTP/1.1 200"));
        assert!(resp2.contains("local://"));

        // Custom locale PUT -> GET -> DELETE roundtrip
        let put_body = br#"{"name":"Deutsch","strings":{"app.title":"FilePass 2.0"}}"#;
        let mut s_put = TcpStream::connect(handle.addr).await.unwrap();
        let req_put = format!(
            "PUT /api/i18n/locales/de HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FilePass-Token: secret-test-token\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            put_body.len(),
            std::str::from_utf8(put_body).unwrap()
        );
        s_put.write_all(req_put.as_bytes()).await.unwrap();
        let mut out_put = Vec::new();
        s_put.read_to_end(&mut out_put).await.unwrap();
        assert!(String::from_utf8_lossy(&out_put).starts_with("HTTP/1.1 200"));

        let mut s_get = TcpStream::connect(handle.addr).await.unwrap();
        s_get
            .write_all(b"GET /api/i18n/locales HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FilePass-Token: secret-test-token\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut out_get = Vec::new();
        s_get.read_to_end(&mut out_get).await.unwrap();
        let resp_get = String::from_utf8_lossy(&out_get);
        assert!(resp_get.contains("Deutsch"));

        let mut s_del = TcpStream::connect(handle.addr).await.unwrap();
        s_del
            .write_all(b"DELETE /api/i18n/locales/de HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FilePass-Token: secret-test-token\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut out_del = Vec::new();
        s_del.read_to_end(&mut out_del).await.unwrap();
        assert!(String::from_utf8_lossy(&out_del).starts_with("HTTP/1.1 200"));

        // Diagnostics endpoint
        let mut s_diag = TcpStream::connect(handle.addr).await.unwrap();
        s_diag
            .write_all(b"GET /api/diagnostics HTTP/1.1\r\nHost: 127.0.0.1\r\nX-FilePass-Token: secret-test-token\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut out_diag = Vec::new();
        s_diag.read_to_end(&mut out_diag).await.unwrap();
        assert!(String::from_utf8_lossy(&out_diag).contains("recent_errors"));

        let _ = fs::remove_dir_all(&loc_dir);
        handle.shutdown();
    }
}
