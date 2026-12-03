use std::path::PathBuf;

use anyhow::Result;
use filepass_daemon::{DaemonConfig, discover_default_ui_dir, start_daemon};

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let bind_addr = std::env::var("SKILLPASS_BIND")
        .or_else(|_| std::env::var("FILEPASS2_BIND"))
        .unwrap_or_else(|_| "auto:47831".into());
    let token = std::env::var("SKILLPASS_TOKEN")
        .or_else(|_| std::env::var("FILEPASS2_TOKEN"))
        .unwrap_or_else(|_| filepass_sync::load_or_create_ui_token());
    let static_dir = std::env::var_os("SKILLPASS_UI_DIR")
        .or_else(|| std::env::var_os("FILEPASS2_UI_DIR"))
        .map(PathBuf::from)
        .or_else(discover_default_ui_dir);

    let mut handle = start_daemon(DaemonConfig {
        bind_addr,
        token: token.clone(),
        static_dir,
        enable_sync: true,
        ..DaemonConfig::default()
    })
    .await?;

    println!(
        "SkillPass daemon ({}) listening at {}/?token={}",
        handle.sync_engine_mode, handle.url, handle.token
    );

    tokio::signal::ctrl_c().await?;
    handle.shutdown_async().await;
    Ok(())
}
