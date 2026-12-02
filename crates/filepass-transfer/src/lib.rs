use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use filepass_core::{
    ConflictPolicy, CreateTransferRequest, TransferEvent, TransferItem, TransferItemStatus,
    TransferJob, TransferJobStatus, TransferMode, VfsUri,
};
use tokio::sync::{Mutex, Notify, RwLock, Semaphore, broadcast, mpsc};
use tokio::task::JoinSet;
use uuid::Uuid;
use walkdir::WalkDir;

const SMALL_FILE_THRESHOLD: u64 = 4 * 1024 * 1024;
const MAX_CONCURRENT_WORKERS: usize = 4;
const MAX_VOLUME_CONCURRENCY: usize = 2;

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

struct JobPlanDirs {
    dirs_to_create: Vec<PathBuf>,
    move_dir_roots: Vec<PathBuf>,
}

#[derive(Clone)]
pub struct TransferManager {
    jobs: Arc<RwLock<HashMap<String, TransferJob>>>,
    controls: Arc<RwLock<HashMap<String, Arc<JobControl>>>>,
    plan_dirs: Arc<Mutex<HashMap<String, JobPlanDirs>>>,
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
        let (events_tx, _) = broadcast::channel(512);
        Self {
            jobs: Arc::new(RwLock::new(HashMap::new())),
            controls: Arc::new(RwLock::new(HashMap::new())),
            plan_dirs: Arc::new(Mutex::new(HashMap::new())),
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

        let (items, dirs_to_create, move_dir_roots) =
            tokio::task::spawn_blocking(move || expand_transfer_plan(&source_paths, &dest_dir))
                .await??;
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
        self.plan_dirs.lock().await.insert(
            job_id.clone(),
            JobPlanDirs {
                dirs_to_create,
                move_dir_roots,
            },
        );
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
            .or_insert_with(|| Arc::new(Semaphore::new(MAX_VOLUME_CONCURRENCY)))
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

        let plan_dirs = self.plan_dirs.lock().await.remove(&job_id);
        if let Some(ref dirs) = plan_dirs {
            let dirs_to_create = dirs.dirs_to_create.clone();
            let _ = tokio::task::spawn_blocking(move || {
                for d in dirs_to_create {
                    let _ = fs::create_dir_all(&d);
                }
            })
            .await;
        }

        let job_start = Instant::now();
        let session_bytes = Arc::new(AtomicU64::new(0));
        let worker_sem = Arc::new(Semaphore::new(MAX_CONCURRENT_WORKERS));
        let mut join_set = JoinSet::new();

        for (idx, item) in items_snapshot.into_iter().enumerate() {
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

            let worker_permit = match worker_sem.clone().acquire_owned().await {
                Ok(p) => p,
                Err(_) => break,
            };

            if !ctrl.wait_if_paused().await {
                drop(worker_permit);
                let mut jobs = self.jobs.write().await;
                if let Some(job) = jobs.get_mut(&job_id) {
                    job.status = TransferJobStatus::Cancelled;
                    job.current_file = None;
                    let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                }
                return;
            }

            let src = PathBuf::from(&item.source_path);
            let dst = PathBuf::from(&item.dest_path);
            let vol_sem = if item.total_bytes > SMALL_FILE_THRESHOLD {
                Some(self.volume_semaphore(&dst).await)
            } else {
                None
            };

            let jobs_arc = Arc::clone(&self.jobs);
            let events_tx = self.events_tx.clone();
            let jid = job_id.clone();
            let ctrl_c = Arc::clone(&ctrl);
            let sb = Arc::clone(&session_bytes);

            join_set.spawn(async move {
                let _wp = worker_permit;
                let _vp = match vol_sem {
                    Some(sem) => sem.acquire_owned().await.ok(),
                    None => None,
                };

                {
                    let mut jobs = jobs_arc.write().await;
                    if let Some(job) = jobs.get_mut(&jid) {
                        job.items[idx].status = TransferItemStatus::Running;
                        recompute_job_aggregates(job, job.speed_bps, Some(item.source_path.clone()));
                        let _ = events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                    }
                }

                let res = execute_single_item(
                    &jobs_arc,
                    &events_tx,
                    &jid,
                    idx,
                    &src,
                    &dst,
                    mode,
                    verify_after_copy,
                    conflict_policy,
                    &ctrl_c,
                    job_start,
                    &sb,
                )
                .await;

                let done_total = sb.load(Ordering::Relaxed);
                let elapsed = job_start.elapsed().as_secs_f64().max(0.05);
                let speed = (done_total as f64 / elapsed) as u64;

                let mut jobs = jobs_arc.write().await;
                if let Some(job) = jobs.get_mut(&jid) {
                    match res {
                        Ok(ItemOutcome::Copied {
                            bytes,
                            source_hash,
                            dest_hash,
                        }) => {
                            job.items[idx].status = TransferItemStatus::Done;
                            job.items[idx].bytes_done = bytes;
                            job.items[idx].source_blake3 = Some(source_hash);
                            job.items[idx].dest_blake3 = dest_hash;
                        }
                        Ok(ItemOutcome::Skipped) => {
                            job.items[idx].status = TransferItemStatus::Skipped;
                            job.items[idx].bytes_done = job.items[idx].total_bytes;
                        }
                        Err(e) => {
                            if !ctrl_c.cancelled.load(Ordering::SeqCst) {
                                job.items[idx].status = TransferItemStatus::Failed;
                                job.items[idx].error = Some(format!("{e:#}"));
                            }
                        }
                    }
                    recompute_job_aggregates(job, speed, None);
                    let _ = events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                }
            });
        }

        while join_set.join_next().await.is_some() {}

        let (failed_files, cancelled) = {
            let jobs = self.jobs.read().await;
            let failed = jobs.get(&job_id).map(|j| j.failed_files).unwrap_or(0);
            (failed, ctrl.cancelled.load(Ordering::SeqCst))
        };

        if mode == TransferMode::Move
            && !cancelled
            && failed_files == 0
            && let Some(dirs) = plan_dirs
        {
            let roots = dirs.move_dir_roots;
            let _ = tokio::task::spawn_blocking(move || {
                for root in roots {
                    remove_empty_dirs_bottom_up(&root);
                }
            })
            .await;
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

fn canonical_or_norm(p: &Path) -> PathBuf {
    if let Ok(c) = fs::canonicalize(p) {
        return c;
    }
    if let (Some(parent), Some(name)) = (p.parent(), p.file_name())
        && let Ok(cp) = fs::canonicalize(parent)
    {
        return cp.join(name);
    }
    p.to_path_buf()
}

fn remove_empty_dirs_bottom_up(root: &Path) {
    if !root.is_dir() {
        return;
    }
    let mut dirs: Vec<PathBuf> = WalkDir::new(root)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_dir())
        .map(|e| e.into_path())
        .collect();
    dirs.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    for d in dirs {
        let _ = fs::remove_dir(&d);
    }
}

fn hash_file_sync(path: &Path) -> Result<String> {
    let mut f = File::open(path)?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 512 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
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
    session_bytes: &Arc<AtomicU64>,
) -> Result<ItemOutcome> {
    let src_meta = fs::metadata(src)
        .with_context(|| format!("Cannot read source file {}", src.display()))?;
    let total_bytes = src_meta.len();
    let src_mtime = src_meta.modified().ok();

    let dst = match resolve_conflict(src, raw_dst, conflict_policy)? {
        ConflictResolution::Skip => return Ok(ItemOutcome::Skipped),
        ConflictResolution::WriteTo(target) => target,
    };

    // Guard against copying/moving a file directly onto itself
    if canonical_or_norm(src) == canonical_or_norm(&dst) {
        return Ok(ItemOutcome::Skipped);
    }

    if let Some(parent) = dst.parent()
        && !parent.exists()
    {
        fs::create_dir_all(parent)?;
    }

    // Fast path: atomic same-filesystem rename on Move when destination does not exist yet
    if mode == TransferMode::Move
        && !verify_after_copy
        && !dst.exists()
        && fs::rename(src, &dst).is_ok()
    {
        let hash = hash_file_blake3(src_or_dst(&dst)).await?;
        session_bytes.fetch_add(total_bytes, Ordering::Relaxed);
        return Ok(ItemOutcome::Copied {
            bytes: total_bytes,
            source_hash: hash.clone(),
            dest_hash: Some(hash),
        });
    }

    let tmp_name = format!(".filepass-copy-{}.part", Uuid::new_v4().simple());
    let tmp_dst = dst
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(tmp_name);

    // Fast single-thread path for small files <= 4 MiB (zero channel/thread-pair overhead, reused 64 KiB buffer)
    if total_bytes <= SMALL_FILE_THRESHOLD {
        let src_p = src.to_path_buf();
        let tmp_p = tmp_dst.clone();
        let dst_p = dst.clone();
        let ctrl_c = Arc::clone(ctrl);
        let sb = Arc::clone(session_bytes);
        return tokio::task::spawn_blocking(move || -> Result<ItemOutcome> {
            let mut f_in = File::open(&src_p)
                .with_context(|| format!("Failed to open source {}", src_p.display()))?;
            let mut f_out = File::create(&tmp_p)
                .with_context(|| format!("Failed to create target {}", tmp_p.display()))?;
            let mut hasher = blake3::Hasher::new();
            let mut buf = vec![0u8; 64 * 1024];
            let mut copied = 0u64;

            loop {
                while ctrl_c.paused.load(Ordering::SeqCst) {
                    if ctrl_c.cancelled.load(Ordering::SeqCst) {
                        drop(f_out);
                        let _ = fs::remove_file(&tmp_p);
                        bail!("Cancelled");
                    }
                    std::thread::sleep(std::time::Duration::from_millis(40));
                }
                if ctrl_c.cancelled.load(Ordering::SeqCst) {
                    drop(f_out);
                    let _ = fs::remove_file(&tmp_p);
                    bail!("Cancelled");
                }
                let n = f_in.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
                f_out.write_all(&buf[..n])?;
                copied += n as u64;
            }
            f_out.flush()?;
            drop(f_out);
            drop(f_in);

            let source_hash = hasher.finalize().to_hex().to_string();
            let dest_hash = if verify_after_copy {
                let verified = hash_file_sync(&tmp_p)?;
                if verified != source_hash {
                    let _ = fs::remove_file(&tmp_p);
                    bail!("BLAKE3 verification mismatch after copy ({verified} != {source_hash})");
                }
                Some(verified)
            } else {
                None
            };

            if dst_p.exists() {
                let _ = fs::remove_file(&dst_p);
            }
            fs::rename(&tmp_p, &dst_p)
                .with_context(|| format!("Failed to finalize destination {}", dst_p.display()))?;
            if let Some(mtime) = src_mtime
                && let Ok(f) = fs::OpenOptions::new().write(true).open(&dst_p)
            {
                let _ = f.set_modified(mtime);
            }
            if mode == TransferMode::Move {
                fs::remove_file(&src_p).with_context(|| {
                    format!(
                        "Copied to {}, but failed to remove source {}",
                        dst_p.display(),
                        src_p.display()
                    )
                })?;
            }
            sb.fetch_add(copied, Ordering::Relaxed);
            Ok(ItemOutcome::Copied {
                bytes: copied,
                source_hash,
                dest_hash,
            })
        })
        .await?;
    }

    // Large file pipeline with 2 recycled ping-pong buffers (zero inner-loop allocations)
    let buf_size = adaptive_buffer_size(total_bytes);
    let (free_tx, mut free_rx) = mpsc::channel::<Vec<u8>>(2);
    let _ = free_tx.try_send(vec![0u8; buf_size]);
    let _ = free_tx.try_send(vec![0u8; buf_size]);

    let (chunk_tx, mut chunk_rx) = mpsc::channel::<(Vec<u8>, usize)>(2);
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
            let Some(mut buf) = free_rx.blocking_recv() else {
                bail!("Buffer pool closed prematurely");
            };
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            if chunk_tx.blocking_send((buf, n)).is_err() {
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
        while let Some((buf, n)) = chunk_rx.blocking_recv() {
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
            out.write_all(&buf[..n])?;
            written += n as u64;
            let _ = progress_tx.try_send(written);
            let _ = free_tx.blocking_send(buf);
        }
        out.flush()?;
        Ok(written)
    });

    // Live progress listener
    let mut last_emit = Instant::now();
    let mut last_reported_item_bytes = 0u64;
    while let Some(bytes_written) = progress_rx.recv().await {
        let delta = bytes_written.saturating_sub(last_reported_item_bytes);
        if delta > 0 {
            session_bytes.fetch_add(delta, Ordering::Relaxed);
            last_reported_item_bytes = bytes_written;
        }
        if last_emit.elapsed().as_millis() >= 120 {
            last_emit = Instant::now();
            let elapsed = job_start.elapsed().as_secs_f64().max(0.05);
            let speed = (session_bytes.load(Ordering::Relaxed) as f64 / elapsed) as u64;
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

    let (source_hash, actual_written) = match (read_res, write_res) {
        (Ok(h), Ok(w)) => (h, w),
        (Err(e), _) | (_, Err(e)) => {
            let _ = fs::remove_file(&tmp_dst);
            return Err(e);
        }
    };
    let final_delta = actual_written.saturating_sub(last_reported_item_bytes);
    if final_delta > 0 {
        session_bytes.fetch_add(final_delta, Ordering::Relaxed);
    }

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

fn expand_transfer_plan(
    sources: &[PathBuf],
    dest_dir: &Path,
) -> Result<(Vec<TransferItem>, Vec<PathBuf>, Vec<PathBuf>)> {
    let mut items = Vec::new();
    let mut dirs_to_create = Vec::new();
    let mut move_dir_roots = Vec::new();
    let dest_canon = canonical_or_norm(dest_dir);

    for src in sources {
        let symlink_meta = fs::symlink_metadata(src);
        let Ok(smeta) = symlink_meta else {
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
        };

        let target_meta = fs::metadata(src).unwrap_or(smeta);
        if target_meta.is_file() {
            let name = src.file_name().context("Source has no file name")?;
            items.push(TransferItem {
                id: Uuid::new_v4().to_string(),
                source_path: src.to_string_lossy().to_string(),
                dest_path: dest_dir.join(name).to_string_lossy().to_string(),
                total_bytes: target_meta.len(),
                bytes_done: 0,
                status: TransferItemStatus::Pending,
                source_blake3: None,
                dest_blake3: None,
                error: None,
            });
        } else if target_meta.is_dir() {
            let src_canon = canonical_or_norm(src);
            if dest_canon == src_canon || dest_canon.starts_with(&src_canon) {
                bail!(
                    "Cannot copy/move directory '{}' into itself or a subdirectory",
                    src.display()
                );
            }
            move_dir_roots.push(src.to_path_buf());
            let root_name = src.file_name().context("Source dir has no name")?;
            let base_parent = src.parent().unwrap_or(src);
            for entry in WalkDir::new(src).into_iter().filter_map(Result::ok) {
                let rel = entry
                    .path()
                    .strip_prefix(base_parent)
                    .unwrap_or(root_name.as_ref());
                let ft = entry.file_type();
                if ft.is_dir() {
                    dirs_to_create.push(dest_dir.join(rel));
                } else if ft.is_file()
                    || (ft.is_symlink() && fs::metadata(entry.path()).is_ok_and(|m| m.is_file()))
                {
                    let size = fs::metadata(entry.path()).map(|m| m.len()).unwrap_or(0);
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
    Ok((items, dirs_to_create, move_dir_roots))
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

    #[tokio::test]
    async fn fast_small_files_empty_dirs_and_self_copy_guard_work() {
        let root = std::env::temp_dir().join(format!("filepass2_tr_fast_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let src_dir = root.join("src");
        let empty_sub = src_dir.join("empty_folder");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&empty_sub).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let mut sources = vec![VfsUri::local(&src_dir).raw];
        for i in 0..8 {
            let p = src_dir.join(format!("tiny_{i}.bin"));
            fs::write(&p, vec![0x42; 8 * 1024]).unwrap();
        }

        let mgr = TransferManager::new();
        let job = mgr
            .start_job(CreateTransferRequest {
                sources: sources.drain(..).collect(),
                dest_dir: VfsUri::local(&dst_dir).raw,
                mode: TransferMode::Copy,
                verify_after_copy: false,
                conflict_policy: ConflictPolicy::Overwrite,
            })
            .await
            .unwrap();

        let done = wait_job_finished(&mgr, &job.id).await;
        assert_eq!(done.status, TransferJobStatus::Completed);
        assert_eq!(done.completed_files, 8);
        assert!(dst_dir.join("src/empty_folder").is_dir());
        assert_eq!(fs::read(dst_dir.join("src/tiny_0.bin")).unwrap().len(), 8 * 1024);

        // Copying directory into itself must be rejected
        let self_dir_res = mgr
            .start_job(CreateTransferRequest {
                sources: vec![VfsUri::local(&src_dir).raw],
                dest_dir: VfsUri::local(&empty_sub).raw,
                mode: TransferMode::Copy,
                verify_after_copy: false,
                conflict_policy: ConflictPolicy::Overwrite,
            })
            .await;
        assert!(self_dir_res.is_err());

        // Copying a file onto its own directory skips safely without data loss
        let single_file = src_dir.join("tiny_0.bin");
        let self_file_job = mgr
            .start_job(CreateTransferRequest {
                sources: vec![VfsUri::local(&single_file).raw],
                dest_dir: VfsUri::local(&src_dir).raw,
                mode: TransferMode::Copy,
                verify_after_copy: false,
                conflict_policy: ConflictPolicy::Overwrite,
            })
            .await
            .unwrap();
        let self_done = wait_job_finished(&mgr, &self_file_job.id).await;
        assert_eq!(self_done.skipped_files, 1);
        assert_eq!(fs::read(&single_file).unwrap().len(), 8 * 1024);

        let _ = fs::remove_dir_all(&root);
    }
}
