use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use filepass_core::{
    ConflictPolicy, CreateTransferRequest, TransferAuditEntry, TransferEvent, TransferItem,
    TransferItemStatus, TransferJob, TransferJobStatus, TransferMode, VfsUri,
};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, Notify, RwLock, Semaphore, broadcast, mpsc};
use tokio::task::JoinSet;
use uuid::Uuid;
use walkdir::WalkDir;

const SMALL_FILE_THRESHOLD: u64 = 4 * 1024 * 1024;
const CHECKPOINT_INTERVAL_BYTES: u64 = 4 * 1024 * 1024;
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

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct JobMetaContext {
    actor_sub: String,
    device_name: String,
    source_summary: String,
    dest_summary: String,
    started_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ResumePartMeta {
    src_size: u64,
    src_mtime_ms: u64,
    bytes_written: u64,
    target_path: String,
}

struct JournalDb {
    conn: std::sync::Mutex<Connection>,
}

fn job_status_str(status: TransferJobStatus) -> &'static str {
    match status {
        TransferJobStatus::Queued => "queued",
        TransferJobStatus::Running => "running",
        TransferJobStatus::Paused => "paused",
        TransferJobStatus::Completed => "completed",
        TransferJobStatus::CompletedWithErrors => "completed_with_errors",
        TransferJobStatus::Cancelled => "cancelled",
    }
}

impl JournalDb {
    fn open(dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir)
            .with_context(|| format!("Failed to create transfer journal dir {}", dir.display()))?;
        let db_path = dir.join("transfers.db");
        let conn = Connection::open(&db_path)
            .with_context(|| format!("Failed to open transfer journal {}", db_path.display()))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            CREATE TABLE IF NOT EXISTS transfer_jobs (
                id TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                job_json TEXT NOT NULL,
                meta_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS transfer_audit_log (
                id TEXT PRIMARY KEY,
                job_id TEXT NOT NULL,
                mode TEXT NOT NULL,
                label TEXT NOT NULL,
                actor_sub TEXT NOT NULL,
                device_name TEXT NOT NULL,
                source_summary TEXT NOT NULL,
                dest_summary TEXT NOT NULL,
                total_files INTEGER NOT NULL,
                completed_files INTEGER NOT NULL,
                failed_files INTEGER NOT NULL,
                total_bytes INTEGER NOT NULL,
                verified_blake3 INTEGER NOT NULL,
                status TEXT NOT NULL,
                started_at_ms INTEGER NOT NULL,
                finished_at_ms INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_audit_finished ON transfer_audit_log(finished_at_ms DESC);
            ",
        )?;
        Ok(Self {
            conn: std::sync::Mutex::new(conn),
        })
    }

    fn upsert_job(&self, job: &TransferJob, ctx: &JobMetaContext) {
        let Ok(job_json) = serde_json::to_string(job) else {
            return;
        };
        let Ok(meta_json) = serde_json::to_string(ctx) else {
            return;
        };
        let Ok(conn) = self.conn.lock() else {
            return;
        };
        let _ = conn.execute(
            "INSERT INTO transfer_jobs (id, status, job_json, meta_json, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               status = excluded.status,
               job_json = excluded.job_json,
               meta_json = excluded.meta_json,
               updated_at_ms = excluded.updated_at_ms",
            params![
                job.id,
                job_status_str(job.status),
                job_json,
                meta_json,
                now_ms() as i64
            ],
        );
    }

    fn load_unfinished_jobs(&self) -> Vec<(TransferJob, JobMetaContext)> {
        let Ok(conn) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = conn.prepare(
            "SELECT job_json, meta_json FROM transfer_jobs
             WHERE status IN ('queued', 'running', 'paused')
             ORDER BY updated_at_ms DESC LIMIT 32",
        ) else {
            return Vec::new();
        };
        let rows = match stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        }) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        let mut out = Vec::new();
        for row in rows.flatten() {
            if let Ok(mut job) = serde_json::from_str::<TransferJob>(&row.0) {
                let ctx = serde_json::from_str::<JobMetaContext>(&row.1).unwrap_or_default();
                job.status = TransferJobStatus::Paused;
                job.resumable = true;
                job.current_file = None;
                for item in &mut job.items {
                    if matches!(
                        item.status,
                        TransferItemStatus::Running | TransferItemStatus::Verifying
                    ) {
                        item.status = TransferItemStatus::Pending;
                    }
                }
                recompute_job_aggregates(&mut job, 0, None);
                out.push((job, ctx));
            }
        }
        out
    }

    fn insert_audit(&self, entry: &TransferAuditEntry) {
        let Ok(conn) = self.conn.lock() else {
            return;
        };
        let _ = conn.execute(
            "INSERT OR REPLACE INTO transfer_audit_log
             (id, job_id, mode, label, actor_sub, device_name, source_summary, dest_summary,
              total_files, completed_files, failed_files, total_bytes, verified_blake3,
              status, started_at_ms, finished_at_ms, duration_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                entry.id,
                entry.job_id,
                entry.mode,
                entry.label,
                entry.actor_sub,
                entry.device_name,
                entry.source_summary,
                entry.dest_summary,
                entry.total_files as i64,
                entry.completed_files as i64,
                entry.failed_files as i64,
                entry.total_bytes as i64,
                if entry.verified_blake3 { 1i64 } else { 0i64 },
                entry.status,
                entry.started_at_ms as i64,
                entry.finished_at_ms as i64,
                entry.duration_ms as i64
            ],
        );
    }

    fn list_audit(&self, limit: usize) -> Vec<TransferAuditEntry> {
        let Ok(conn) = self.conn.lock() else {
            return Vec::new();
        };
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, job_id, mode, label, actor_sub, device_name, source_summary, dest_summary,
                    total_files, completed_files, failed_files, total_bytes, verified_blake3,
                    status, started_at_ms, finished_at_ms, duration_ms
             FROM transfer_audit_log
             ORDER BY finished_at_ms DESC LIMIT ?1",
        ) else {
            return Vec::new();
        };
        let rows = match stmt.query_map(params![limit.clamp(1, 1000) as i64], |r| {
            Ok(TransferAuditEntry {
                id: r.get(0)?,
                job_id: r.get(1)?,
                mode: r.get(2)?,
                label: r.get(3)?,
                actor_sub: r.get(4)?,
                device_name: r.get(5)?,
                source_summary: r.get(6)?,
                dest_summary: r.get(7)?,
                total_files: r.get::<_, i64>(8)? as usize,
                completed_files: r.get::<_, i64>(9)? as usize,
                failed_files: r.get::<_, i64>(10)? as usize,
                total_bytes: r.get::<_, i64>(11)? as u64,
                verified_blake3: r.get::<_, i64>(12)? != 0,
                status: r.get(13)?,
                started_at_ms: r.get::<_, i64>(14)? as u64,
                finished_at_ms: r.get::<_, i64>(15)? as u64,
                duration_ms: r.get::<_, i64>(16)? as u64,
            })
        }) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        rows.flatten().collect()
    }
}

#[derive(Clone)]
pub struct TransferManager {
    jobs: Arc<RwLock<HashMap<String, TransferJob>>>,
    controls: Arc<RwLock<HashMap<String, Arc<JobControl>>>>,
    plan_dirs: Arc<Mutex<HashMap<String, JobPlanDirs>>>,
    job_meta: Arc<Mutex<HashMap<String, JobMetaContext>>>,
    mem_audit: Arc<Mutex<Vec<TransferAuditEntry>>>,
    journal: Option<Arc<JournalDb>>,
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
            job_meta: Arc::new(Mutex::new(HashMap::new())),
            mem_audit: Arc::new(Mutex::new(Vec::new())),
            journal: None,
            volume_locks: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
        }
    }

    pub fn open(journal_dir: PathBuf) -> Result<Self> {
        let db = Arc::new(JournalDb::open(journal_dir)?);
        let unfinished = db.load_unfinished_jobs();
        let (events_tx, _) = broadcast::channel(512);
        let mut jobs_map = HashMap::new();
        let mut meta_map = HashMap::new();
        for (job, ctx) in unfinished {
            let jid = job.id.clone();
            jobs_map.insert(jid.clone(), job);
            meta_map.insert(jid, ctx);
        }
        Ok(Self {
            jobs: Arc::new(RwLock::new(jobs_map)),
            controls: Arc::new(RwLock::new(HashMap::new())),
            plan_dirs: Arc::new(Mutex::new(HashMap::new())),
            job_meta: Arc::new(Mutex::new(meta_map)),
            mem_audit: Arc::new(Mutex::new(Vec::new())),
            journal: Some(db),
            volume_locks: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
        })
    }

    async fn persist_job_snapshot(&self, job: &TransferJob) {
        if let Some(ref db) = self.journal {
            let ctx = self
                .job_meta
                .lock()
                .await
                .get(&job.id)
                .cloned()
                .unwrap_or_default();
            db.upsert_job(job, &ctx);
        }
    }

    async fn record_audit(&self, job: &TransferJob) {
        let ctx = self
            .job_meta
            .lock()
            .await
            .get(&job.id)
            .cloned()
            .unwrap_or_default();
        let finished_ms = now_ms();
        let started_ms = if ctx.started_at_ms > 0 {
            ctx.started_at_ms
        } else {
            job.created_at_ms
        };
        let entry = TransferAuditEntry {
            id: Uuid::new_v4().to_string(),
            job_id: job.id.clone(),
            mode: match job.mode {
                TransferMode::Copy => "copy".to_string(),
                TransferMode::Move => "move".to_string(),
            },
            label: job.label.clone().unwrap_or_else(|| {
                if job.mode == TransferMode::Move {
                    "Áthelyezés".to_string()
                } else {
                    "Másolás".to_string()
                }
            }),
            actor_sub: ctx.actor_sub,
            device_name: ctx.device_name,
            source_summary: ctx.source_summary,
            dest_summary: ctx.dest_summary,
            total_files: job.total_files,
            completed_files: job.completed_files,
            failed_files: job.failed_files,
            total_bytes: job.bytes_done.max(job.total_bytes),
            verified_blake3: job.verify_after_copy,
            status: job_status_str(job.status).to_string(),
            started_at_ms: started_ms,
            finished_at_ms: finished_ms,
            duration_ms: finished_ms.saturating_sub(started_ms),
        };
        if let Some(ref db) = self.journal {
            db.insert_audit(&entry);
        }
        let mut mem = self.mem_audit.lock().await;
        mem.insert(0, entry);
        if mem.len() > 500 {
            mem.truncate(500);
        }
    }

    pub async fn list_audit_log(&self, limit: usize) -> Vec<TransferAuditEntry> {
        if let Some(ref db) = self.journal {
            return db.list_audit(limit);
        }
        let mem = self.mem_audit.lock().await;
        mem.iter().take(limit.clamp(1, 500)).cloned().collect()
    }

    pub async fn export_audit_csv(&self, limit: usize) -> String {
        let rows = self.list_audit_log(limit).await;
        let mut out = String::from(
            "id,job_id,mode,label,actor_sub,device_name,source_summary,dest_summary,total_files,completed_files,failed_files,total_bytes,verified_blake3,status,started_at_ms,finished_at_ms,duration_ms\n",
        );
        let esc = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
        for r in rows {
            out.push_str(&format!(
                "{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
                esc(&r.id),
                esc(&r.job_id),
                esc(&r.mode),
                esc(&r.label),
                esc(&r.actor_sub),
                esc(&r.device_name),
                esc(&r.source_summary),
                esc(&r.dest_summary),
                r.total_files,
                r.completed_files,
                r.failed_files,
                r.total_bytes,
                r.verified_blake3,
                esc(&r.status),
                r.started_at_ms,
                r.finished_at_ms,
                r.duration_ms
            ));
        }
        out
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
        let snapshot = {
            let mut jobs = self.jobs.write().await;
            if let Some(job) = jobs.get_mut(job_id)
                && (job.status == TransferJobStatus::Running
                    || job.status == TransferJobStatus::Queued)
            {
                job.status = TransferJobStatus::Paused;
                job.resumable = true;
                let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                Some(job.clone())
            } else {
                None
            }
        };
        if let Some(j) = snapshot {
            self.persist_job_snapshot(&j).await;
        }
        Ok(())
    }

    pub async fn resume(&self, job_id: &str) -> Result<()> {
        if let Some(ctrl) = self.controls.read().await.get(job_id).cloned() {
            ctrl.paused.store(false, Ordering::SeqCst);
            ctrl.notify.notify_waiters();
            let snapshot = {
                let mut jobs = self.jobs.write().await;
                if let Some(job) = jobs.get_mut(job_id)
                    && job.status == TransferJobStatus::Paused
                {
                    job.status = TransferJobStatus::Running;
                    let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                    Some(job.clone())
                } else {
                    None
                }
            };
            if let Some(j) = snapshot {
                self.persist_job_snapshot(&j).await;
            }
            return Ok(());
        }

        // Restored persisted job from SQLite journal after app restart
        let snapshot = {
            let mut jobs = self.jobs.write().await;
            let job = jobs.get_mut(job_id).context("Transfer job not found")?;
            for item in &mut job.items {
                if matches!(
                    item.status,
                    TransferItemStatus::Running | TransferItemStatus::Verifying
                ) {
                    item.status = TransferItemStatus::Pending;
                }
            }
            job.status = TransferJobStatus::Queued;
            let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
            job.clone()
        };
        self.persist_job_snapshot(&snapshot).await;

        let ctrl = JobControl::new();
        self.controls
            .write()
            .await
            .insert(job_id.to_string(), ctrl.clone());
        let mgr = self.clone();
        let jid = job_id.to_string();
        tokio::spawn(async move {
            mgr.run_job(jid, ctrl).await;
        });
        Ok(())
    }

    pub async fn cancel(&self, job_id: &str) -> Result<()> {
        if let Some(ctrl) = self.controls.read().await.get(job_id).cloned() {
            ctrl.cancelled.store(true, Ordering::SeqCst);
            ctrl.paused.store(false, Ordering::SeqCst);
            ctrl.notify.notify_waiters();
            return Ok(());
        }
        // Restored paused job with no active task yet: mark Cancelled directly & clean up resume parts
        let snapshot = {
            let mut jobs = self.jobs.write().await;
            if let Some(job) = jobs.get_mut(job_id) {
                for it in &job.items {
                    if it.status != TransferItemStatus::Done {
                        cleanup_resume_artifacts(
                            &job.id,
                            Path::new(&it.source_path),
                            Path::new(&it.dest_path),
                        );
                    }
                }
                job.status = TransferJobStatus::Cancelled;
                job.resumable = false;
                job.current_file = None;
                let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                Some(job.clone())
            } else {
                None
            }
        };
        if let Some(j) = snapshot {
            self.persist_job_snapshot(&j).await;
            self.record_audit(&j).await;
        }
        Ok(())
    }

    pub async fn start_job(&self, req: CreateTransferRequest) -> Result<TransferJob> {
        self.start_job_with_context(req, None, None, None).await
    }

    pub async fn start_job_with_context(
        &self,
        req: CreateTransferRequest,
        label: Option<String>,
        actor_sub: Option<String>,
        device_name: Option<String>,
    ) -> Result<TransferJob> {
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
        let source_summary = source_paths
            .first()
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        let dest_summary = dest_dir.display().to_string();
        let target_name = req.target_name;

        let (items, dirs_to_create, move_dir_roots) = tokio::task::spawn_blocking(move || {
            expand_transfer_plan(&source_paths, &dest_dir, target_name.as_deref())
        })
        .await??;

        self.launch_planned_job(
            items,
            dirs_to_create,
            move_dir_roots,
            req.mode,
            req.verify_after_copy,
            req.conflict_policy,
            label,
            actor_sub,
            device_name,
            source_summary,
            dest_summary,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_pair_job(
        &self,
        pairs: Vec<(PathBuf, PathBuf)>,
        mode: TransferMode,
        verify_after_copy: bool,
        conflict_policy: ConflictPolicy,
        label: Option<String>,
        actor_sub: Option<String>,
        device_name: Option<String>,
        source_summary: String,
        dest_summary: String,
    ) -> Result<TransferJob> {
        if pairs.is_empty() {
            bail!("No transfer pairs supplied");
        }
        let items = tokio::task::spawn_blocking(move || -> Result<Vec<TransferItem>> {
            let mut list = Vec::with_capacity(pairs.len());
            for (src, dst) in pairs {
                let meta = fs::metadata(&src).ok();
                if meta.as_ref().is_some_and(|m| m.is_dir()) {
                    let _ = fs::create_dir_all(&dst);
                    continue;
                }
                let size = meta.map(|m| m.len()).unwrap_or(0);
                list.push(TransferItem {
                    id: Uuid::new_v4().to_string(),
                    source_path: src.to_string_lossy().to_string(),
                    dest_path: dst.to_string_lossy().to_string(),
                    total_bytes: size,
                    bytes_done: 0,
                    status: TransferItemStatus::Pending,
                    source_blake3: None,
                    dest_blake3: None,
                    error: None,
                });
            }
            Ok(list)
        })
        .await??;

        self.launch_planned_job(
            items,
            Vec::new(),
            Vec::new(),
            mode,
            verify_after_copy,
            conflict_policy,
            label,
            actor_sub,
            device_name,
            source_summary,
            dest_summary,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn launch_planned_job(
        &self,
        items: Vec<TransferItem>,
        dirs_to_create: Vec<PathBuf>,
        move_dir_roots: Vec<PathBuf>,
        mode: TransferMode,
        verify_after_copy: bool,
        conflict_policy: ConflictPolicy,
        label: Option<String>,
        actor_sub: Option<String>,
        device_name: Option<String>,
        source_summary: String,
        dest_summary: String,
    ) -> Result<TransferJob> {
        let total_bytes: u64 = items.iter().map(|i| i.total_bytes).sum();
        let job_id = Uuid::new_v4().to_string();
        let started_at_ms = now_ms();

        let job = TransferJob {
            id: job_id.clone(),
            mode,
            verify_after_copy,
            conflict_policy,
            status: TransferJobStatus::Queued,
            total_files: items.len(),
            completed_files: 0,
            failed_files: 0,
            skipped_files: 0,
            total_bytes,
            bytes_done: 0,
            speed_bps: 0,
            current_file: None,
            created_at_ms: started_at_ms,
            resumable: true,
            label,
            items,
        };

        let ctx = JobMetaContext {
            actor_sub: actor_sub.unwrap_or_else(|| "local".to_string()),
            device_name: device_name.unwrap_or_else(|| "local-node".to_string()),
            source_summary,
            dest_summary,
            started_at_ms,
        };
        self.job_meta.lock().await.insert(job_id.clone(), ctx);

        let ctrl = JobControl::new();
        self.plan_dirs.lock().await.insert(
            job_id.clone(),
            JobPlanDirs {
                dirs_to_create,
                move_dir_roots,
            },
        );
        self.jobs.write().await.insert(job_id.clone(), job.clone());
        self.controls
            .write()
            .await
            .insert(job_id.clone(), ctrl.clone());
        self.persist_job_snapshot(&job).await;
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

        let finished_snapshot = {
            let mut jobs = self.jobs.write().await;
            if let Some(job) = jobs.get_mut(&job_id) {
                job.status = if ctrl.cancelled.load(Ordering::SeqCst) {
                    TransferJobStatus::Cancelled
                } else if job.failed_files > 0 {
                    TransferJobStatus::CompletedWithErrors
                } else {
                    TransferJobStatus::Completed
                };
                job.resumable = false;
                job.current_file = None;
                let _ = self.events_tx.send(TransferEvent::JobUpdated { job: job.clone() });
                Some(job.clone())
            } else {
                None
            }
        };
        if let Some(j) = finished_snapshot {
            self.persist_job_snapshot(&j).await;
            self.record_audit(&j).await;
        }
    }
}

fn resume_part_paths(job_id: &str, src: &Path, raw_dst: &Path) -> (PathBuf, PathBuf) {
    let key = format!("{}|{}|{}", job_id, src.display(), raw_dst.display());
    let digest = blake3::hash(key.as_bytes()).to_hex().to_string();
    let short = &digest[..12];
    let parent = raw_dst.parent().unwrap_or_else(|| Path::new("."));
    let part = parent.join(format!(".filepass-resume-{short}.part"));
    let meta = parent.join(format!(".filepass-resume-{short}.part.meta"));
    (part, meta)
}

fn cleanup_resume_artifacts(job_id: &str, src: &Path, raw_dst: &Path) {
    let (part, meta) = resume_part_paths(job_id, src, raw_dst);
    let _ = fs::remove_file(part);
    let _ = fs::remove_file(meta);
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

    let (part_path, meta_path) = resume_part_paths(job_id, src, raw_dst);
    let src_mtime_ms = src_mtime
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    // Check deterministic checkpointed .part file before running conflict rename/skip on resumed transfers
    let mut resume_offset = 0u64;
    let mut resumed_target: Option<PathBuf> = None;
    if total_bytes > SMALL_FILE_THRESHOLD
        && part_path.is_file()
        && let Ok(meta_raw) = fs::read_to_string(&meta_path)
        && let Ok(rmeta) = serde_json::from_str::<ResumePartMeta>(&meta_raw)
        && rmeta.src_size == total_bytes
        && rmeta.src_mtime_ms == src_mtime_ms
        && let Ok(pmeta) = fs::metadata(&part_path)
    {
        let usable = rmeta.bytes_written.min(pmeta.len());
        if usable > 0 && usable < total_bytes {
            resume_offset = usable;
            resumed_target = Some(PathBuf::from(rmeta.target_path));
        }
    }

    let dst = if let Some(target) = resumed_target {
        target
    } else {
        match resolve_conflict(src, raw_dst, conflict_policy)? {
            ConflictResolution::Skip => return Ok(ItemOutcome::Skipped),
            ConflictResolution::WriteTo(target) => target,
        }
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
        && resume_offset == 0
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

    let tmp_dst = if total_bytes > SMALL_FILE_THRESHOLD {
        part_path.clone()
    } else {
        let tmp_name = format!(".filepass-copy-{}.part", Uuid::new_v4().simple());
        dst.parent()
            .unwrap_or_else(|| Path::new("."))
            .join(tmp_name)
    };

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

    // Large file pipeline with 2 recycled ping-pong buffers & 4 MiB resumable checkpoints
    let buf_size = adaptive_buffer_size(total_bytes);
    let (free_tx, mut free_rx) = mpsc::channel::<Vec<u8>>(2);
    let _ = free_tx.try_send(vec![0u8; buf_size]);
    let _ = free_tx.try_send(vec![0u8; buf_size]);

    let (chunk_tx, mut chunk_rx) = mpsc::channel::<(Vec<u8>, usize)>(2);
    let (progress_tx, mut progress_rx) = mpsc::channel::<u64>(64);

    let src_read = src.to_path_buf();
    let ctrl_read = Arc::clone(ctrl);
    let read_handle = tokio::task::spawn_blocking(move || -> Result<Option<String>> {
        let mut f = File::open(&src_read)
            .with_context(|| format!("Failed to open source {}", src_read.display()))?;
        let mut hasher = if resume_offset == 0 {
            Some(blake3::Hasher::new())
        } else {
            f.seek(SeekFrom::Start(resume_offset))?;
            None
        };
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
            if let Some(ref mut h) = hasher {
                h.update(&buf[..n]);
            }
            if chunk_tx.blocking_send((buf, n)).is_err() {
                bail!("Writer closed prematurely");
            }
        }
        Ok(hasher.map(|h| h.finalize().to_hex().to_string()))
    });

    let tmp_write = tmp_dst.clone();
    let meta_write = meta_path.clone();
    let target_str = dst.to_string_lossy().to_string();
    let ctrl_write = Arc::clone(ctrl);
    let write_handle = tokio::task::spawn_blocking(move || -> Result<u64> {
        let mut out = if resume_offset > 0 {
            let mut existing = fs::OpenOptions::new()
                .write(true)
                .open(&tmp_write)
                .with_context(|| format!("Failed to reopen resume target {}", tmp_write.display()))?;
            existing.set_len(resume_offset)?;
            existing.seek(SeekFrom::Start(resume_offset))?;
            existing
        } else {
            File::create(&tmp_write)
                .with_context(|| format!("Failed to create target {}", tmp_write.display()))?
        };
        let mut written = resume_offset;
        let mut last_checkpoint = resume_offset;
        let save_meta = |bytes_written: u64| {
            let meta = ResumePartMeta {
                src_size: total_bytes,
                src_mtime_ms,
                bytes_written,
                target_path: target_str.clone(),
            };
            if let Ok(json) = serde_json::to_string(&meta) {
                let _ = fs::write(&meta_write, json);
            }
        };
        save_meta(written);

        while let Some((buf, n)) = chunk_rx.blocking_recv() {
            while ctrl_write.paused.load(Ordering::SeqCst) {
                out.flush()?;
                save_meta(written);
                if ctrl_write.cancelled.load(Ordering::SeqCst) {
                    drop(out);
                    let _ = fs::remove_file(&tmp_write);
                    let _ = fs::remove_file(&meta_write);
                    bail!("Cancelled");
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if ctrl_write.cancelled.load(Ordering::SeqCst) {
                drop(out);
                let _ = fs::remove_file(&tmp_write);
                let _ = fs::remove_file(&meta_write);
                bail!("Cancelled");
            }
            out.write_all(&buf[..n])?;
            written += n as u64;
            if written.saturating_sub(last_checkpoint) >= CHECKPOINT_INTERVAL_BYTES {
                out.flush()?;
                save_meta(written);
                last_checkpoint = written;
            }
            let _ = progress_tx.try_send(written);
            let _ = free_tx.blocking_send(buf);
        }
        out.flush()?;
        save_meta(written);
        Ok(written)
    });

    // Live progress listener
    let mut last_emit = Instant::now();
    let mut last_reported_item_bytes = resume_offset;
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

    let (maybe_source_hash, actual_written) = match (read_res, write_res) {
        (Ok(h), Ok(w)) => (h, w),
        (Err(e), _) | (_, Err(e)) => {
            if ctrl.cancelled.load(Ordering::SeqCst) {
                let _ = fs::remove_file(&tmp_dst);
                let _ = fs::remove_file(&meta_path);
            }
            return Err(e);
        }
    };
    let final_delta = actual_written.saturating_sub(last_reported_item_bytes);
    if final_delta > 0 {
        session_bytes.fetch_add(final_delta, Ordering::Relaxed);
    }

    let source_hash = match maybe_source_hash {
        Some(h) => h,
        None => hash_file_blake3(src.to_path_buf()).await?,
    };

    let dest_hash = if verify_after_copy || resume_offset > 0 {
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
            let _ = fs::remove_file(&meta_path);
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
    let _ = fs::remove_file(&meta_path);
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

fn validate_target_name(raw: Option<&str>, num_sources: usize) -> Result<Option<String>> {
    let Some(name) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if num_sources != 1 {
        bail!("Target rename is only supported when transferring a single file or folder");
    }
    if name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        bail!("Invalid target name '{name}'");
    }
    Ok(Some(name.to_string()))
}

fn expand_transfer_plan(
    sources: &[PathBuf],
    dest_dir: &Path,
    target_name: Option<&str>,
) -> Result<(Vec<TransferItem>, Vec<PathBuf>, Vec<PathBuf>)> {
    let custom_name = validate_target_name(target_name, sources.len())?;
    let mut items = Vec::new();
    let mut dirs_to_create = Vec::new();
    let mut move_dir_roots = Vec::new();
    let dest_canon = canonical_or_norm(dest_dir);

    for src in sources {
        let symlink_meta = fs::symlink_metadata(src);
        let Ok(smeta) = symlink_meta else {
            let fallback_name = custom_name
                .as_deref()
                .map(std::ffi::OsStr::new)
                .unwrap_or_else(|| src.file_name().unwrap_or_default());
            items.push(TransferItem {
                id: Uuid::new_v4().to_string(),
                source_path: src.to_string_lossy().to_string(),
                dest_path: dest_dir
                    .join(fallback_name)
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
            let name = match custom_name.as_deref() {
                Some(n) => std::ffi::OsStr::new(n),
                None => src.file_name().context("Source has no file name")?,
            };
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
            let root_name = custom_name
                .as_deref()
                .map(std::ffi::OsStr::new)
                .unwrap_or(src.file_name().context("Source dir has no name")?);
            let src_root = src.to_path_buf();
            for entry in WalkDir::new(src).into_iter().filter_map(Result::ok) {
                let inner_rel = entry.path().strip_prefix(&src_root).unwrap_or(Path::new(""));
                let rel = Path::new(root_name).join(inner_rel);
                let ft = entry.file_type();
                if ft.is_dir() {
                    dirs_to_create.push(dest_dir.join(&rel));
                } else if ft.is_file()
                    || (ft.is_symlink() && fs::metadata(entry.path()).is_ok_and(|m| m.is_file()))
                {
                    let size = fs::metadata(entry.path()).map(|m| m.len()).unwrap_or(0);
                    items.push(TransferItem {
                        id: Uuid::new_v4().to_string(),
                        source_path: entry.path().to_string_lossy().to_string(),
                        dest_path: dest_dir.join(&rel).to_string_lossy().to_string(),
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
                target_name: None,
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
                target_name: None,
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
                target_name: None,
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
                target_name: None,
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
                target_name: None,
            })
            .await
            .unwrap();
        let self_done = wait_job_finished(&mgr, &self_file_job.id).await;
        assert_eq!(self_done.skipped_files, 1);
        assert_eq!(fs::read(&single_file).unwrap().len(), 8 * 1024);

        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn resumable_journal_part_checkpoint_and_audit_log_work() {
        let root = std::env::temp_dir().join(format!("filepass2_tr_resume_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let jdir = root.join("journal");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        // 5.5 MiB deterministic payload (> SMALL_FILE_THRESHOLD)
        let big_file = src_dir.join("archive.bin");
        let payload: Vec<u8> = (0..(5 * 1024 * 1024 + 512 * 1024))
            .map(|i| (i % 251) as u8)
            .collect();
        fs::write(&big_file, &payload).unwrap();
        let src_mtime_ms = fs::metadata(&big_file)
            .unwrap()
            .modified()
            .unwrap()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;

        let target_file = dst_dir.join("archive.bin");
        let job_id = Uuid::new_v4().to_string();
        let (part_path, meta_path) = resume_part_paths(&job_id, &big_file, &target_file);
        // Simulate pre-existing 4 MiB checkpoint left after interruption
        let split = 4 * 1024 * 1024usize;
        fs::write(&part_path, &payload[..split]).unwrap();
        fs::write(
            &meta_path,
            serde_json::to_string(&ResumePartMeta {
                src_size: payload.len() as u64,
                src_mtime_ms,
                bytes_written: split as u64,
                target_path: target_file.to_string_lossy().to_string(),
            })
            .unwrap(),
        )
        .unwrap();

        let interrupted_job = TransferJob {
            id: job_id.clone(),
            mode: TransferMode::Copy,
            verify_after_copy: true,
            conflict_policy: ConflictPolicy::Overwrite,
            status: TransferJobStatus::Paused,
            total_files: 1,
            completed_files: 0,
            failed_files: 0,
            skipped_files: 0,
            total_bytes: payload.len() as u64,
            bytes_done: split as u64,
            speed_bps: 0,
            current_file: None,
            created_at_ms: now_ms(),
            resumable: true,
            label: Some("Interrupted backup".to_string()),
            items: vec![TransferItem {
                id: Uuid::new_v4().to_string(),
                source_path: big_file.to_string_lossy().to_string(),
                dest_path: target_file.to_string_lossy().to_string(),
                total_bytes: payload.len() as u64,
                bytes_done: split as u64,
                status: TransferItemStatus::Running,
                source_blake3: None,
                dest_blake3: None,
                error: None,
            }],
        };

        let db = JournalDb::open(jdir.clone()).unwrap();
        db.upsert_job(
            &interrupted_job,
            &JobMetaContext {
                actor_sub: "user_1".to_string(),
                device_name: "mac-studio".to_string(),
                source_summary: src_dir.display().to_string(),
                dest_summary: dst_dir.display().to_string(),
                started_at_ms: now_ms(),
            },
        );
        drop(db);

        // Simulate app restart opening journal & resuming unfinished job
        let mgr = TransferManager::open(jdir).unwrap();
        let loaded = mgr.get_job(&job_id).await.unwrap();
        assert_eq!(loaded.status, TransferJobStatus::Paused);
        assert!(loaded.resumable);
        assert_eq!(loaded.items[0].status, TransferItemStatus::Pending);

        mgr.resume(&job_id).await.unwrap();
        let done = wait_job_finished(&mgr, &job_id).await;
        assert_eq!(done.status, TransferJobStatus::Completed);
        assert_eq!(done.items[0].source_blake3, done.items[0].dest_blake3);
        assert_eq!(fs::read(&target_file).unwrap(), payload);
        assert!(!part_path.exists());
        assert!(!meta_path.exists());

        let audit = mgr.list_audit_log(10).await;
        assert_eq!(audit.len(), 1);
        assert_eq!(audit[0].actor_sub, "user_1");
        assert_eq!(audit[0].device_name, "mac-studio");
        assert!(audit[0].verified_blake3);

        let _ = fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn copy_and_move_with_target_name_rename_work() {
        let root = std::env::temp_dir().join(format!("filepass2_tr_tname_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let src_file = src_dir.join("draft.md");
        fs::write(&src_file, b"# Renamed Copy").unwrap();

        let mgr = TransferManager::new();
        let copy_job = mgr
            .start_job(CreateTransferRequest {
                sources: vec![VfsUri::local(&src_file).raw],
                dest_dir: VfsUri::local(&dst_dir).raw,
                mode: TransferMode::Copy,
                verify_after_copy: true,
                conflict_policy: ConflictPolicy::Overwrite,
                target_name: Some("published.md".to_string()),
            })
            .await
            .unwrap();
        let done_copy = wait_job_finished(&mgr, &copy_job.id).await;
        assert_eq!(done_copy.status, TransferJobStatus::Completed);
        assert_eq!(fs::read_to_string(dst_dir.join("published.md")).unwrap(), "# Renamed Copy");
        assert!(src_file.exists());

        let move_job = mgr
            .start_job(CreateTransferRequest {
                sources: vec![VfsUri::local(&src_file).raw],
                dest_dir: VfsUri::local(&dst_dir).raw,
                mode: TransferMode::Move,
                verify_after_copy: true,
                conflict_policy: ConflictPolicy::Overwrite,
                target_name: Some("final.md".to_string()),
            })
            .await
            .unwrap();
        let done_move = wait_job_finished(&mgr, &move_job.id).await;
        assert_eq!(done_move.status, TransferJobStatus::Completed);
        assert!(!src_file.exists());
        assert_eq!(fs::read_to_string(dst_dir.join("final.md")).unwrap(), "# Renamed Copy");

        let _ = fs::remove_dir_all(&root);
    }
}
