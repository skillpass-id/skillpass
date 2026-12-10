use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use clap::{Parser, Subcommand, ValueEnum};
use filepass_core::{
    ConflictPolicy, CopyPassPlanRequest, CreateTransferRequest, TransferEvent, TransferJobStatus,
    TransferMode, TransferOptions, VfsUri,
};
use filepass_transfer::TransferManager;

#[derive(Debug, Clone, Copy, ValueEnum)]
enum ConflictArg {
    OverwriteNewer,
    Overwrite,
    Skip,
    Rename,
}

impl From<ConflictArg> for ConflictPolicy {
    fn from(value: ConflictArg) -> Self {
        match value {
            ConflictArg::OverwriteNewer => ConflictPolicy::OverwriteNewer,
            ConflictArg::Overwrite => ConflictPolicy::Overwrite,
            ConflictArg::Skip => ConflictPolicy::Skip,
            ConflictArg::Rename => ConflictPolicy::Rename,
        }
    }
}

#[derive(Debug, Parser)]
#[command(
    name = "copypass",
    version,
    about = "CopyPass — Standalone BLAKE3-verified copy, move & capacity-fit CLI powered by SkillPass SafeCopy"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Measure sources & check whether selected items fit in the destination volume
    Plan {
        #[arg(long, short = 'd')]
        dest: String,
        #[arg(long)]
        expand_single: bool,
        #[arg(long)]
        skip_hidden: bool,
        #[arg(long = "exclude")]
        excludes: Vec<String>,
        #[arg(long)]
        json: bool,
        #[arg(required = true)]
        sources: Vec<String>,
    },
    /// Copy files/folders with optional BLAKE3 post-copy verification
    Copy {
        #[arg(long, short = 'd')]
        dest: String,
        #[arg(long)]
        verify: bool,
        #[arg(long, value_enum, default_value_t = ConflictArg::OverwriteNewer)]
        conflict: ConflictArg,
        #[arg(long, default_value_t = 4)]
        concurrency: usize,
        #[arg(long, default_value_t = 1)]
        retries: u8,
        #[arg(long)]
        skip_hidden: bool,
        #[arg(long = "exclude")]
        excludes: Vec<String>,
        #[arg(long)]
        json: bool,
        #[arg(required = true)]
        sources: Vec<String>,
    },
    /// Move files/folders atomically or via verified copy+remove
    Move {
        #[arg(long, short = 'd')]
        dest: String,
        #[arg(long)]
        verify: bool,
        #[arg(long, value_enum, default_value_t = ConflictArg::OverwriteNewer)]
        conflict: ConflictArg,
        #[arg(long, default_value_t = 4)]
        concurrency: usize,
        #[arg(long, default_value_t = 1)]
        retries: u8,
        #[arg(long)]
        skip_hidden: bool,
        #[arg(long = "exclude")]
        excludes: Vec<String>,
        #[arg(long)]
        json: bool,
        #[arg(required = true)]
        sources: Vec<String>,
    },
}

fn to_vfs_uri(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("://") {
        return trimmed.to_string();
    }
    let p = Path::new(trimmed);
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(p)
    };
    VfsUri::local(&abs).raw
}

fn fmt_bytes(b: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut val = b as f64;
    let mut idx = 0usize;
    while val >= 1024.0 && idx + 1 < UNITS.len() {
        val /= 1024.0;
        idx += 1;
    }
    if idx == 0 {
        format!("{b} B")
    } else {
        format!("{val:.2} {}", UNITS[idx])
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let mgr = TransferManager::new();

    match cli.cmd {
        Command::Plan {
            dest,
            expand_single,
            skip_hidden,
            excludes,
            json,
            sources,
        } => {
            let plan = mgr
                .plan_copypass(CopyPassPlanRequest {
                    sources: sources.iter().map(|s| to_vfs_uri(s)).collect(),
                    dest_dir: to_vfs_uri(&dest),
                    expand_single_dir: expand_single,
                    skip_hidden_system: skip_hidden,
                    exclude_patterns: excludes,
                })
                .await?;
            if json {
                println!("{}", serde_json::to_string_pretty(&plan)?);
            } else {
                println!(
                    "Destination: {} ({}) | Free: {} / Total: {}",
                    plan.dest_dir,
                    plan.dest_volume_label,
                    fmt_bytes(plan.dest_free_bytes),
                    fmt_bytes(plan.dest_total_bytes)
                );
                let mut cumulative = 0u64;
                for item in &plan.items {
                    cumulative = cumulative.saturating_add(item.size_bytes);
                    let fits = plan.dest_free_bytes == 0 || cumulative <= plan.dest_free_bytes;
                    let badge = if fits { "[OK  ]" } else { "[OVER]" };
                    println!(
                        "{badge} {:>10}  {:>6} files  {}",
                        fmt_bytes(item.size_bytes),
                        item.file_count,
                        item.path
                    );
                }
                println!(
                    "Total: {} files, {} | Fits: {}",
                    plan.total_files,
                    fmt_bytes(plan.total_bytes),
                    if plan.enough_space { "YES" } else { "NO (exceeds free space)" }
                );
            }
        }
        Command::Copy {
            dest,
            verify,
            conflict,
            concurrency,
            retries,
            skip_hidden,
            excludes,
            json,
            sources,
        } => {
            run_transfer(
                &mgr,
                TransferMode::Copy,
                sources,
                dest,
                verify,
                conflict.into(),
                concurrency,
                retries,
                skip_hidden,
                excludes,
                json,
            )
            .await?;
        }
        Command::Move {
            dest,
            verify,
            conflict,
            concurrency,
            retries,
            skip_hidden,
            excludes,
            json,
            sources,
        } => {
            run_transfer(
                &mgr,
                TransferMode::Move,
                sources,
                dest,
                verify,
                conflict.into(),
                concurrency,
                retries,
                skip_hidden,
                excludes,
                json,
            )
            .await?;
        }
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_transfer(
    mgr: &TransferManager,
    mode: TransferMode,
    sources: Vec<String>,
    dest: String,
    verify: bool,
    conflict: ConflictPolicy,
    concurrency: usize,
    retries: u8,
    skip_hidden: bool,
    excludes: Vec<String>,
    json: bool,
) -> Result<()> {
    let mut rx = mgr.subscribe();
    let job = mgr
        .start_job(CreateTransferRequest {
            sources: sources.iter().map(|s| to_vfs_uri(s)).collect(),
            dest_dir: to_vfs_uri(&dest),
            mode,
            verify_after_copy: verify,
            conflict_policy: conflict,
            target_name: None,
            options: TransferOptions {
                concurrency: Some(concurrency.clamp(1, 16)),
                max_retries: retries,
                skip_hidden_system: skip_hidden,
                exclude_patterns: excludes,
                ..Default::default()
            },
        })
        .await
        .context("Failed to start transfer job")?;
    let job_id = job.id.clone();

    let final_job = loop {
        if let Some(cur) = mgr.get_job(&job_id).await
            && matches!(
                cur.status,
                TransferJobStatus::Completed
                    | TransferJobStatus::CompletedWithErrors
                    | TransferJobStatus::Cancelled
            )
        {
            break cur;
        }
        match rx.recv().await {
            Ok(TransferEvent::JobUpdated { job: upd }) if upd.id == job_id => {
                if matches!(
                    upd.status,
                    TransferJobStatus::Completed
                        | TransferJobStatus::CompletedWithErrors
                        | TransferJobStatus::Cancelled
                ) {
                    break mgr.get_job(&job_id).await.unwrap_or(upd);
                }
            }
            _ => {}
        }
    };

    if json {
        println!("{}", serde_json::to_string_pretty(&final_job)?);
    } else {
        println!(
            "CopyPass {:?} finished ({:?}): {}/{} files ({}/{})",
            mode,
            final_job.status,
            final_job.completed_files,
            final_job.total_files,
            fmt_bytes(final_job.bytes_done),
            fmt_bytes(final_job.total_bytes)
        );
        if final_job.failed_files > 0 {
            anyhow::bail!("{} files failed during transfer", final_job.failed_files);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_parses_plan_and_copy_commands() {
        let parsed = Cli::try_parse_from(["copypass", "plan", "--dest", "/tmp/out", "/tmp/in"])
            .expect("should parse plan");
        assert!(matches!(parsed.cmd, Command::Plan { .. }));

        let parsed_copy = Cli::try_parse_from([
            "copypass",
            "copy",
            "--dest",
            "/tmp/out",
            "--verify",
            "--concurrency",
            "6",
            "/tmp/in",
        ])
        .expect("should parse copy");
        assert!(matches!(parsed_copy.cmd, Command::Copy { verify: true, .. }));
    }

    #[tokio::test]
    async fn plan_copypass_works_from_standalone_cli_layer() {
        let tmp = std::env::temp_dir().join(format!("copypass_cli_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let src_dir = tmp.join("src");
        let dest_dir = tmp.join("dest");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dest_dir).unwrap();
        std::fs::write(src_dir.join("a.bin"), vec![1u8; 2048]).unwrap();

        let mgr = TransferManager::new();
        let plan = mgr
            .plan_copypass(CopyPassPlanRequest {
                sources: vec![to_vfs_uri(&src_dir.to_string_lossy())],
                dest_dir: to_vfs_uri(&dest_dir.to_string_lossy()),
                expand_single_dir: true,
                skip_hidden_system: false,
                exclude_patterns: vec![],
            })
            .await
            .unwrap();
        assert_eq!(plan.total_files, 1);
        assert_eq!(plan.total_bytes, 2048);

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
