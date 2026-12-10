use std::fs::File;
use std::io::Read;
use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use filepass_core::{ConflictPolicy, CreateTransferRequest, TransferJobStatus, TransferMode, VfsUri};
use filepass_daemon::{DaemonConfig, discover_default_ui_dir, start_daemon};
use filepass_sync::config::{PeerStore, peers_file_path};
use filepass_sync::{ensure_or_auto_init, load_or_create_ui_token};
use filepass_transfer::TransferManager;
use filepass_vfs::VfsRouter;

#[derive(Parser)]
#[command(name = "skillpass", version, about = "SkillPass CLI, Headless Daemon & FilePass P2P Sync")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the persistent SkillPass HTTP/WebSocket daemon & FilePass P2P sync engine
    Daemon {
        #[arg(long, default_value = "auto:47831")]
        bind: String,
        #[arg(long)]
        token: Option<String>,
        #[arg(long)]
        ui_dir: Option<PathBuf>,
    },
    /// Show the current P2P sync key (from ~/.config/filepass/.env)
    Key,
    /// Show P2P sync configuration, endpoint ID, and known peers
    SyncStatus,
    /// List a local:// or archive:// VFS directory
    Ls { target: String },
    /// Copy files or directories using the FilePass SafeCopy verified pipeline
    Cp {
        source: PathBuf,
        dest_dir: PathBuf,
        #[arg(long, default_value_t = false)]
        verify: bool,
    },
    /// Compute the BLAKE3 hash of a local file
    Hash { path: PathBuf },
    /// Run a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio
    Mcp {
        #[arg(long)]
        url: Option<String>,
        #[arg(long)]
        token: Option<String>,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Daemon { bind, token, ui_dir } => {
            let tok = token.unwrap_or_else(load_or_create_ui_token);
            let static_dir = ui_dir.or_else(discover_default_ui_dir);
            let mut handle = start_daemon(DaemonConfig {
                bind_addr: bind,
                token: tok,
                static_dir,
                enable_sync: true,
                ..DaemonConfig::default()
            })
            .await?;
            println!(
                "SkillPass UI/API ({}): {}/?token={}",
                handle.sync_engine_mode, handle.url, handle.token
            );
            tokio::signal::ctrl_c().await?;
            handle.shutdown_async().await;
        }
        Commands::Key => {
            let (cfg, created) = ensure_or_auto_init()?;
            if created {
                eprintln!("Generated new P2P sync key.");
            }
            println!("{}", cfg.key);
        }
        Commands::SyncStatus => {
            let (cfg, _) = ensure_or_auto_init()?;
            let secret = cfg.load_or_create_device_secret()?;
            let self_id = secret.public().to_string();
            let peers = peers_file_path()
                .ok()
                .and_then(|p| PeerStore::load_from_path(&p, &cfg, &self_id).ok())
                .map(|s| s.peers.into_iter().collect::<Vec<_>>())
                .unwrap_or_default();
            println!("Device Name : {}", cfg.device_name);
            println!("Role        : {}", cfg.role.as_str());
            println!("Sync Dir    : {}", cfg.sync_dir.display());
            println!("Sync Key    : {}", cfg.key);
            println!("Endpoint ID : {self_id}");
            println!("Known Peers : {}", peers.len());
            for p in peers {
                println!("  - {p}");
            }
        }
        Commands::Ls { target } => {
            let listing = VfsRouter::list_dir(&target, true).await?;
            println!("URI: {}", listing.uri);
            for e in listing.entries {
                let kind = if e.is_dir {
                    "DIR "
                } else if e.is_archive {
                    "ARC "
                } else {
                    "FILE"
                };
                println!("{kind}  {:>10}  {}", e.size, e.name);
            }
        }
        Commands::Cp {
            source,
            dest_dir,
            verify,
        } => {
            let mgr = TransferManager::new();
            let job = mgr
                .start_job(CreateTransferRequest {
                    sources: vec![VfsUri::local(&source).raw],
                    dest_dir: VfsUri::local(&dest_dir).raw,
                    mode: TransferMode::Copy,
                    verify_after_copy: verify,
                    conflict_policy: ConflictPolicy::OverwriteNewer,
                    target_name: None,
                    options: Default::default(),
                })
                .await?;
            loop {
                let cur = mgr.get_job(&job.id).await.unwrap();
                if matches!(
                    cur.status,
                    TransferJobStatus::Completed
                        | TransferJobStatus::CompletedWithErrors
                        | TransferJobStatus::Cancelled
                ) {
                    println!(
                        "Job {:?}: {}/{} files ({} failed), {} bytes",
                        cur.status, cur.completed_files, cur.total_files, cur.failed_files, cur.bytes_done
                    );
                    for item in cur.items.iter().filter(|i| i.error.is_some()) {
                        eprintln!(
                            "  FAILED {}: {}",
                            item.source_path,
                            item.error.as_deref().unwrap_or("")
                        );
                    }
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }
        Commands::Hash { path } => {
            let mut f = File::open(&path)?;
            let mut hasher = blake3::Hasher::new();
            let mut buf = vec![0u8; 1024 * 1024];
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            println!("{}  {}", hasher.finalize().to_hex(), path.display());
        }
        Commands::Mcp { url, token } => {
            let tok = token.unwrap_or_else(load_or_create_ui_token);
            let target_url = url.unwrap_or_else(|| "http://127.0.0.1:47832/mcp".to_string());
            filepass_daemon::run_mcp_stdio_loop(
                DaemonConfig {
                    token: tok.clone(),
                    ..DaemonConfig::default()
                },
                target_url,
                tok,
            )
            .await?;
        }
    }
    Ok(())
}
