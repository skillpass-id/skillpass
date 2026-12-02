use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use filepass_core::{
    ConflictPolicy, CreateTransferRequest, TransferEvent, TransferItem, TransferItemStatus,
    TransferJob, TransferJobStatus, TransferMode, VfsUri,
};
use tokio::sync::{Mutex, Notify, RwLock, Semaphore, broadcast, mpsc};
use uuid::Uuid;
use walkdir::WalkDir;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Adaptive FilePass SafeCopy buffer size based on file size.
pub fn adaptive_buffer_size(file_size: u64) -> usize {
    if file_size < 1024 * 1024 {
        64 * 1024
    } else if file_size < 64 * 1024 * 1024 {
        1024 * 1024
    } else {
        4 * 1024 * 1024
    }
}

struct JobControl {
    paused: AtomicBool,
    cancelled: AtomicBool,
    notify: Notify,
}

impl JobControl {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            paused: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            notify: Notify::new(),
        })
    }

    async fn wait_if_paused(&self) -> bool {
        while self.paused.load(Ordering::SeqCst) {
            if self.cancelled.load(Ordering::SeqCst) {
                return false;
            }
            self.notify.notified().await;
        }
        !self.cancelled.load(Ordering::SeqCst)
    }
}

#[derive(Clone)]
pub struct TransferManager {
    jobs: Arc<RwLock<HashMap<String, TransferJob>>>,
    controls: Arc<RwLock<HashMap<String, Arc<JobControl>>>>,
    volume_locks: Arc<Mutex<HashMap<String, Arc<Semaphore>>>>,
    events_tx: broadcast::Sender<TransferEvent>,
}

impl Default for TransferManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TransferManager {
    pub fn new() -> Self {
        let (events_tx, _) = broadcast::channel(256);
        Self {
            jobs: Arc::new(RwLock::new(HashMap::new())),
            controls: Arc::new(RwLock::new(HashMap::new())),
            volume_locks: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<TransferEvent> {
        self.events_tx.subscribe()
    }

    pub async fn list_jobs(&self) -> Vec<TransferJob> {
        let mut out: Vec<TransferJob> = self.jobs.read().await.values().cloned().collect();
        out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
        out
    }

    pub async fn get_job(&self, job_id: &str) -> Option<TransferJob> {
        self.jobs.read().await.get(job_id).cloned()
    }

    pub async fn pause(&self, job_id: &str) -> Result<()> {
        if let Some(ctrl) = self.controls.read().await.get(job_id).cloned() {
            ctrl.paused.store(true, Ordering::SeqCst);
            ctrl.notify.notify_waiters();
        }
        if let Some(job) = self.jobs.write().await.get_mut(job_id) {
            if job.status == TransferJobStatus::Running || job.status == TransferJobStatus::Queued {
                job.status = TransferJobStatus::Paused;
                let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            }
        }
        Ok(())
    }

    pub async fn resume(&self, job_id: &str) -> Result<()> {
        if let Some(ctrl) = self.controls.read().await.get(job_id).cloned() {
            ctrl.paused.store(false, Ordering::SeqCst);
            ctrl.notify.notify_waiters();
        }
        if let Some(job) = self.jobs.write().await.get_mut(job_id) {
            if job.status == TransferJobStatus::Paused {
                job.status = TransferJobStatus::Running;
                let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            }
        }
        Ok(())
    }

    pub async fn cancel(&self, job_id: &str) -> Result<()> {
        if let Some(ctrl) = self.controls.read().await.get(job_id).cloned() {
            ctrl.cancelled.store(true, Ordering::SeqCst);
            ctrl.paused.store(false, Ordering::SeqCst);
            ctrl.notify.notify_waiters();
        }
        Ok(())
    }

    pub async fn start_job(&self, req: CreateTransferRequest) -> Result<TransferJob> {
        let dest_uri = VfsUri::parse(&req.dest_dir)?;
        let dest_dir = dest_uri
            .as_local_path()
            .context("Destination must currently be a local:// directory")?;

        let mut source_paths = Vec::with_capacity(req.sources.len());
        for s in &req.sources {
            let u = VfsUri::parse(s)?;
            let p = u
                .as_local_path()
                .context("Source must currently be a local:// path")?;
            source_paths.push(p);
        }

        let items = tokio::task::spawn_blocking(move || expand_transfer_items(&source_paths, &dest_dir)).await??;
        let total_bytes: u64 = items.iter().map(|i| i.total_bytes).sum();
        let job_id = Uuid::new_v4().to_string();

        let job = TransferJob {
            id: job_id.clone(),
            mode: req.mode,
            verify_after_copy: req.verify_after_copy,
            conflict_policy: req.conflict_policy,
            status: TransferJobStatus::Queued,
            total_files: items.len(),
            completed_files: 0,
            failed_files: 0,
            skipped_files: 0,
            total_bytes,
            bytes_done: 0,
            speed_bps: 0,
            current_file: None,
            created_at_ms: now_ms(),
            items,
        };

        let ctrl = JobControl::new();
        self.jobs.write().await.insert(job_id.clone(), job.clone());
        self.controls.write().await.insert(job_id.clone(), ctrl.clone());
        let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });

        let mgr = self.clone();
        tokio::spawn(async move {
            mgr.run_job(job_id, ctrl).await;
        });

        Ok(job)
    }

    /// Re-queues ONLY failed items in `job_id` without re-copying already completed files.
    pub async fn retry_failed(&self, job_id: &str) -> Result<TransferJob> {
        let updated = {
            let mut jobs = self.jobs.write().await;
            let job = jobs.get_mut(job_id).context("Transfer job not found")?;
            let mut has_failed = false;
            for item in &mut job.items {
                if item.status == TransferItemStatus::Failed {
                    item.status = TransferItemStatus::Pending;
                    item.bytes_done = 0;
                    item.error = None;
                    has_failed = true;
                }
            }
            if !has_failed {
                bail!("No failed items to retry in job {job_id}");
            }
            job.failed_files = 0;
            job.status = TransferJobStatus::Queued;
            recompute_job_aggregates(job, 0, None);
            job.clone()
        };

        let ctrl = JobControl::new();
        self.controls
            .write()
            .await
            .insert(job_id.to_string(), ctrl.clone());
        let _ = self
            .events_tx
            .send(TransferEvent::JobUpdated { job: updated.clone() });

        let mgr = self.clone();
        let id_owned = job_id.to_string();
        tokio::spawn(async move {
            mgr.run_job(id_owned, ctrl).await;
        });

        Ok(updated)
    }

    async fn volume_semaphore(&self, dest_path: &Path) -> Arc<Semaphore> {
        let key = volume_bucket(dest_path);
        let mut locks = self.volume_locks.lock().await;
        locks
            .entry(key)
            .or_insert_with(|| Arc::new(Semaphore::new(1)))
            .clone()
    }

    async fn run_job(&self, job_id: String, ctrl: Arc<JobControl>) {
        let (items_snapshot, mode, verify_after_copy, conflict_policy) = {
            let mut jobs = self.jobs.write().await;
            let Some(job) = jobs.get_mut(&job_id) else {
                return;
            };
            job.status = TransferJobStatus::Running;
            let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            (
                job.items.clone(),
                job.mode,
                job.verify_after_copy,
                job.conflict_policy,
            )
        };

        let job_start = Instant::now();
        let mut session_bytes: u64 = 0;

        for (idx, item) in items_snapshot.iter().enumerate() {
            if item.status != TransferItemStatus::Pending {
                continue;
            }
            if !ctrl.wait_if_paused().await {
                let mut jobs = self.jobs.write().await;
                if let Some(job) = jobs.get_mut(&job_id) {
                    job.status = TransferJobStatus::Cancelled;
                    job.current_file = None;
                    let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                }
                return;
            }

            {
                let mut jobs = self.jobs.write().await;
                if let Some(job) = jobs.get_mut(&job_id) {
                    job.items[idx].status = TransferItemStatus::Running;
                    recompute_job_aggregates(job, 0, Some(item.source_path.clone()));
                    let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                }
            }

            let src = PathBuf::from(&item.source_path);
            let dst = PathBuf::from(&item.dest_path);
            let sem = self.volume_semaphore(&dst).await;
            let _permit = sem.acquire_owned().await.ok();

            let res = execute_single_item(
                &self.jobs,
                &self.events_tx,
                &job_id,
                idx,
                &src,
                &dst,
                mode,
                verify_after_copy,
                conflict_policy,
                &ctrl,
                job_start,
                &mut session_bytes,
            )
            .await;

            match res {
                Ok(outcome) => {
                    let mut jobs = self.jobs.write().await;
                    if let Some(job) = jobs.get_mut(&job_id) {
                        match outcome {
                            ItemOutcome::Copied {
                                bytes,
                                source_hash,
                                dest_hash,
                            } => {
                                job.items[idx].status = TransferItemStatus::Done;
                                job.items[idx].bytes_done = bytes;
                                job.items[idx].source_blake3 = Some(source_hash);
                                job.items[idx].dest_blake3 = dest_hash;
                            }
                            ItemOutcome::Skipped => {
                                job.items[idx].status = TransferItemStatus::Skipped;
                                job.items[idx].bytes_done = job.items[idx].total_bytes;
                            }
                        }
                        let elapsed = job_start.elapsed().as_secs_f64().max(0.05);
                        let speed = (session_bytes as f64 / elapsed) as u64;
                        recompute_job_aggregates(job, speed, None);
                        let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                    }
                }
                Err(e) => {
                    let mut jobs = self.jobs.write().await;
                    if let Some(job) = jobs.get_mut(&job_id) {
                        if ctrl.cancelled.load(Ordering::SeqCst) {
                            job.status = TransferJobStatus::Cancelled;
                            job.current_file = None;
                            let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                            return;
                        }
                        // SafeCopy non-blocking fault tolerance: record error and continue!
                        job.items[idx].status = TransferItemStatus::Failed;
                        job.items[idx].error = Some(format!("{e:#}"));
                        let elapsed = job_start.elapsed().as_secs_f64().max(0.05);
                        let speed = (session_bytes as f64 / elapsed) as u64;
                        recompute_job_aggregates(job, speed, None);
                        let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                    }
                }
            }
        }

        let mut jobs = self.jobs.write().await;
        if let Some(job) = jobs.get_mut(&job_id) {
            job.status = if ctrl.cancelled.load(Ordering::SeqCst) {
                TransferJobStatus::Cancelled
            } else if job.failed_files > 0 {
                TransferJobStatus::CompletedWithErrors
            } else {
                TransferJobStatus::Completed
            };
            job.current_file = None;
            let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
        }
    }
}

enum ItemOutcome {
    Copied {
        bytes: u64,
        source_hash: String,
        dest_hash: Option<String>,
    },
    Skipped,
}

#[allow(clippy::too_many_arguments)]
async fn execute_single_item(
    jobs: &Arc<RwLock<HashMap<String, TransferJob>>>,
    events_tx: &broadcast::Sender<TransferEvent>,
    job_id: &str,
    idx: usize,
    src: &Path,
    raw_dst: &Path,
    mode: TransferMode,
    verify_after_copy: bool,
    conflict_policy: ConflictPolicy,
    ctrl: &Arc<JobControl>,
    job_start: Instant,
    session_bytes: &mut u64,
) -> Result<ItemOutcome> {
    let src_meta = fs::metadata(src)
        .with_context(|| format!("Cannot read source file {}", src.display()))?;
    let total_bytes = src_meta.len();
    let src_mtime = src_meta.modified().ok();

    let dst = match resolve_conflict(src, raw_dst, conflict_policy)? {
        ConflictResolution::Skip => return Ok(ItemOutcome::Skipped),
        ConflictResolution::WriteTo(target) => target,
    };

    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }

    // Fast path: atomic same-filesystem rename on Move when destination does not exist yet
    if mode == TransferMode::Move && !verify_after_copy && !dst.exists() {
        if fs::rename(src, &dst).is_ok() {
            let hash = hash_file_blake3(src_or_dst(&dst)).await?;
            *session_bytes += total_bytes;
            return Ok(ItemOutcome::Copied {
                bytes: total_bytes,
                source_hash: hash.clone(),
                dest_hash: Some(hash),
            });
        }
    }

    let tmp_name = format!(
        ".filepass-copy-{}.part",
        Uuid::new_v4().simple()
    );
    let tmp_dst = dst
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(tmp_name);

    let buf_size = adaptive_buffer_size(total_bytes);
    let (chunk_tx, mut chunk_rx) = mpsc::channel::<Vec<u8>>(8);
    let (progress_tx, mut progress_rx) = mpsc::channel::<u64>(64);

    let src_read = src.to_path_buf();
    let ctrl_read = Arc::clone(ctrl);
    let read_handle = tokio::task::spawn_blocking(move || -> Result<String> {
        let mut f = File::open(&src_read)
            .with_context(|| format!("Failed to open source {}", src_read.display()))?;
        let mut hasher = blake3::Hasher::new();
        loop {
            if ctrl_read.cancelled.load(Ordering::SeqCst) {
                bail!("Cancelled");
            }
            let mut buf = vec![0u8; buf_size];
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            buf.truncate(n);
            hasher.update(&buf);
            if chunk_tx.blocking_send(buf).is_err() {
                bail!("Writer closed prematurely");
            }
        }
        Ok(hasher.finalize().to_hex().to_string())
    });

    let tmp_write = tmp_dst.clone();
    let ctrl_write = Arc::clone(ctrl);
    let write_handle = tokio::task::spawn_blocking(move || -> Result<u64> {
        let mut out = File::create(&tmp_write)
            .with_context(|| format!("Failed to create target {}", tmp_write.display()))?;
        let mut written = 0u64;
        while let Some(buf) = chunk_rx.blocking_recv() {
            while ctrl_write.paused.load(Ordering::SeqCst) {
                if ctrl_write.cancelled.load(Ordering::SeqCst) {
                    let _ = fs::remove_file(&tmp_write);
                    bail!("Cancelled");
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if ctrl_write.cancelled.load(Ordering::SeqCst) {
                let _ = fs::remove_file(&tmp_write);
                bail!("Cancelled");
            }
            out.write_all(&buf)?;
            written += buf.len() as u64;
            let _ = progress_tx.try_send(written);
        }
        out.flush()?;
        out.sync_all()?;
        Ok(written)
    });

    // Live progress listener
    let mut last_emit = Instant::now();
    while let Some(bytes_written) = progress_rx.recv().await {
        if last_emit.elapsed().as_millis() >= 120 {
            last_emit = Instant::now();
            let elapsed = job_start.elapsed().as_secs_f64().max(0.05);
            let speed = ((*session_bytes + bytes_written) as f64 / elapsed) as u64;
            let mut guard = jobs.write().await;
            if let Some(job) = guard.get_mut(job_id) {
                job.items[idx].bytes_done = bytes_written;
                recompute_job_aggregates(job, speed, Some(src.display().to_string()));
                let _ = events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            }
        }
    }

    let read_res = read_handle.await?;
    let write_res = write_handle.await?;

    let source_hash = match (read_res, write_res) {
        (Ok(h), Ok(_)) => h,
        (Err(e), _) | (_, Err(e)) => {
            let _ = fs::remove_file(&tmp_dst);
            return Err(e);
        }
    };

    let dest_hash = if verify_after_copy {
        {
            let mut guard = jobs.write().await;
            if let Some(job) = guard.get_mut(job_id) {
                job.items[idx].status = TransferItemStatus::Verifying;
                let _ = events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            }
        }
        let verified = hash_file_blake3(tmp_dst.clone()).await?;
        if verified != source_hash {
            let _ = fs::remove_file(&tmp_dst);
            bail!("BLAKE3 verification mismatch after copy ({verified} != {source_hash})");
        }
        Some(verified)
    } else {
        None
    };

    if dst.exists() {
        let _ = fs::remove_file(&dst);
    }
    fs::rename(&tmp_dst, &dst)
        .with_context(|| format!("Failed to finalize destination {}", dst.display()))?;
    if let Some(mtime) = src_mtime
        && let Ok(f) = fs::OpenOptions::new().write(true).open(&dst)
    {
        let _ = f.set_modified(mtime);
    }

    if mode == TransferMode::Move {
        fs::remove_file(src)
            .with_context(|| format!("Copied to {}, but failed to remove source {}", dst.display(), src.display()))?;
    }

    *session_bytes += total_bytes;
    Ok(ItemOutcome::Copied {
        bytes: total_bytes,
        source_hash,
        dest_hash,
    })
}

fn src_or_dst(p: &Path) -> PathBuf {
    p.to_path_buf()
}

async fn hash_file_blake3(path: PathBuf) -> Result<String> {
    tokio::task::spawn_blocking(move || {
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
        Ok(hasher.finalize().to_hex().to_string())
    })
    .await?
}

enum ConflictResolution {
    Skip,
    WriteTo(PathBuf),
}

fn resolve_conflict(src: &Path, dst: &Path, policy: ConflictPolicy) -> Result<ConflictResolution> {
    if !dst.exists() {
        return Ok(ConflictResolution::WriteTo(dst.to_path_buf()));
    }
    match policy {
        ConflictPolicy::Overwrite => Ok(ConflictResolution::WriteTo(dst.to_path_buf())),
        ConflictPolicy::Skip => Ok(ConflictResolution::Skip),
        ConflictPolicy::OverwriteNewer => {
            let s_mtime = fs::metadata(src)?.modified().ok();
            let d_mtime = fs::metadata(dst)?.modified().ok();
            let s_len = fs::metadata(src)?.len();
            let d_len = fs::metadata(dst)?.len();
            if let (Some(sm), Some(dm)) = (s_mtime, d_mtime) {
                if sm > dm || (sm == dm && s_len != d_len) {
                    return Ok(ConflictResolution::WriteTo(dst.to_path_buf()));
                }
            }
            Ok(ConflictResolution::Skip)
        }
        ConflictPolicy::Rename => {
            let parent = dst.parent().unwrap_or_else(|| Path::new("."));
            let stem = dst
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("file");
            let ext = dst.extension().and_then(|s| s.to_str());
            for n in 1..=9999 {
                let candidate_name = match ext {
                    Some(e) => format!("{stem} ({n}).{e}"),
                    None => format!("{stem} ({n})"),
                };
                let candidate = parent.join(candidate_name);
                if !candidate.exists() {
                    return Ok(ConflictResolution::WriteTo(candidate));
                }
            }
            bail!("Could not find unique renamed filename for {}", dst.display());
        }
    }
}

fn expand_transfer_items(sources: &[PathBuf], dest_dir: &Path) -> Result<Vec<TransferItem>> {
    let mut items = Vec::new();
    for src in sources {
        if !src.exists() {
            items.push(TransferItem {
                id: Uuid::new_v4().to_string(),
                source_path: src.to_string_lossy().to_string(),
                dest_path: dest_dir
                    .join(src.file_name().unwrap_or_default())
                    .to_string_lossy()
                    .to_string(),
                total_bytes: 0,
                bytes_done: 0,
                status: TransferItemStatus::Pending,
                source_blake3: None,
                dest_blake3: None,
                error: None,
            });
            continue;
        }
        if src.is_file() {
            let name = src.file_name().context("Source has no file name")?;
            let meta = fs::metadata(src)?;
            items.push(TransferItem {
                id: Uuid::new_v4().to_string(),
                source_path: src.to_string_lossy().to_string(),
                dest_path: dest_dir.join(name).to_string_lossy().to_string(),
                total_bytes: meta.len(),
                bytes_done: 0,
                status: TransferItemStatus::Pending,
                source_blake3: None,
                dest_blake3: None,
                error: None,
            });
        } else if src.is_dir() {
            let root_name = src.file_name().context("Source dir has no name")?;
            let base_parent = src.parent().unwrap_or(src);
            for entry in WalkDir::new(src).into_iter().filter_map(Result::ok) {
                if entry.file_type().is_file() {
                    let rel = entry
                        .path()
                        .strip_prefix(base_parent)
                        .unwrap_or(root_name.as_ref());
                    let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    items.push(TransferItem {
                        id: Uuid::new_v4().to_string(),
                        source_path: entry.path().to_string_lossy().to_string(),
                        dest_path: dest_dir.join(rel).to_string_lossy().to_string(),
                        total_bytes: size,
                        bytes_done: 0,
                        status: TransferItemStatus::Pending,
                        source_blake3: None,
                        dest_blake3: None,
                        error: None,
                    });
                }
            }
        }
    }
    Ok(items)
}

fn recompute_job_aggregates(job: &mut TransferJob, speed_bps: u64, current_file: Option<String>) {
    job.completed_files = job
        .items
        .iter()
        .filter(|i| i.status == TransferItemStatus::Done)
        .count();
    job.failed_files = job
        .items
        .iter()
        .filter(|i| i.status == TransferItemStatus::Failed)
        .count();
    job.skipped_files = job
        .items
        .iter()
        .filter(|i| i.status == TransferItemStatus::Skipped)
        .count();
    job.bytes_done = job.items.iter().map(|i| i.bytes_done).sum();
    job.speed_bps = speed_bps;
    job.current_file = current_file;
}

fn volume_bucket(path: &Path) -> String {
    let s = path.to_string_lossy();
    #[cfg(windows)]
    {
        if s.len() >= 2 && s.as_bytes()[1] == b':' {
            return s[..2].to_ascii_uppercase();
        }
    }
    #[cfg(unix)]
    {
        if s.starts_with("/Volumes/") {
            let parts: Vec<&str> = s.split('/').collect();
            if parts.len() >= 3 {
                return format!("/Volumes/{}", parts[2]);
            }
        }
        if s.starts_with("/media/") || s.starts_with("/mnt/") {
            let parts: Vec<&str> = s.split('/').collect();
            if parts.len() >= 4 {
                return format!("/{}/{}/{}", parts[1], parts[2], parts[3]);
            }
        }
    }
    "default-volume".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn wait_job_finished(mgr: &TransferManager, job_id: &str) -> TransferJob {
        for _ in 0..100 {
            let job = mgr.get_job(job_id).await.unwrap();
            if matches!(
                job.status,
                TransferJobStatus::Completed
                    | TransferJobStatus::CompletedWithErrors
                    | TransferJobStatus::Cancelled
            ) {
                return job;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        panic!("Transfer job timed out");
    }

    #[tokio::test]
    async fn safecopy_pipeline_verifies_blake3_and_retries_only_failed() {
        let root = std::env::temp_dir().join(format!("filepass2_tr_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let ok_file = src_dir.join("ok.bin");
        let missing_then_fixed = src_dir.join("recover.txt");
        fs::write(&ok_file, vec![0xAB; 256 * 1024]).unwrap();

        let mgr = TransferManager::new();
        let job = mgr
            .start_job(CreateTransferRequest {
                sources: vec![
                    VfsUri::local(&ok_file).raw,
                    VfsUri::local(&missing_then_fixed).raw,
                ],
                dest_dir: VfsUri::local(&dst_dir).raw,
                mode: TransferMode::Copy,
                verify_after_copy: true,
                conflict_policy: ConflictPolicy::Overwrite,
            })
            .await
            .unwrap();

        let done = wait_job_finished(&mgr, &job.id).await;
        assert_eq!(done.status, TransferJobStatus::CompletedWithErrors);
        assert_eq!(done.completed_files, 1);
        assert_eq!(done.failed_files, 1);
        assert_eq!(
            done.items[0].source_blake3,
            done.items[0].dest_blake3
        );
        assert!(done.items[0].source_blake3.is_some());

        // Fix the missing file and retry ONLY failed items
        fs::write(&missing_then_fixed, b"Recovered content!").unwrap();
        mgr.retry_failed(&job.id).await.unwrap();
        let retried = wait_job_finished(&mgr, &job.id).await;
        assert_eq!(retried.status, TransferJobStatus::Completed);
        assert_eq!(retried.completed_files, 2);
        assert_eq!(retried.failed_files, 0);
        assert_eq!(
            fs::read_to_string(dst_dir.join("recover.txt")).unwrap(),
            "Recovered content!"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn conflict_rename_and_move_work() {
        let root = std::env::temp_dir().join(format!("filepass2_tr_mv_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let src_file = src_dir.join("note.txt");
        fs::write(&src_file, b"new version").unwrap();
        fs::write(dst_dir.join("note.txt"), b"existing").unwrap();

        let mgr = TransferManager::new();
        let job = mgr
            .start_job(CreateTransferRequest {
                sources: vec![VfsUri::local(&src_file).raw],
                dest_dir: VfsUri::local(&dst_dir).raw,
                mode: TransferMode::Move,
                verify_after_copy: true,
                conflict_policy: ConflictPolicy::Rename,
            })
            .await
            .unwrap();

        let done = wait_job_finished(&mgr, &job.id).await;
        assert_eq!(done.status, TransferJobStatus::Completed);
        assert!(!src_file.exists());
        assert_eq!(fs::read_to_string(dst_dir.join("note.txt")).unwrap(), "existing");
        assert_eq!(
            fs::read_to_string(dst_dir.join("note (1).txt")).unwrap(),
            "new version"
        );

        let _ = fs::remove_dir_all(&root);
    }
}
