use std::fs::File;
use std::io::Read;
use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use filepass_core::{ConflictPolicy, CreateTransferRequest, TransferJobStatus, TransferMode, VfsUri};
use filepass_daemon::{DaemonConfig, generate_session_token, start_daemon};
use filepass_transfer::TransferManager;
use filepass_vfs::VfsRouter;

#[derive(Parser)]
#[command(name = "filepass2", version, about = "FilePass 2.0 CLI & Headless Daemon")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the persistent FilePass 2.0 HTTP/WebSocket daemon
    Daemon {
        #[arg(long, default_value = "127.0.0.1:47832")]
        bind: String,
        #[arg(long)]
        token: Option<String>,
        #[arg(long)]
        ui_dir: Option<PathBuf>,
    },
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
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Daemon { bind, token, ui_dir } => {
            let tok = token.unwrap_or_else(generate_session_token);
            let mut handle = start_daemon(DaemonConfig {
                bind_addr: bind,
                token: tok,
                static_dir: ui_dir,
                ..DaemonConfig::default()
            })
            .await?;
            println!("FilePass 2.0 UI/API: {}/?token={}", handle.url, handle.token);
            tokio::signal::ctrl_c().await?;
            handle.shutdown();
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
    }
    Ok(())
}
