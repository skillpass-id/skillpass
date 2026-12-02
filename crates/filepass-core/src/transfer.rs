use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferMode {
    Copy,
    Move,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictPolicy {
    #[default]
    OverwriteNewer,
    Overwrite,
    Skip,
    Rename,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferItemStatus {
    Pending,
    Running,
    Verifying,
    Done,
    Skipped,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferJobStatus {
    Queued,
    Running,
    Paused,
    Completed,
    CompletedWithErrors,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferItem {
    pub id: String,
    pub source_path: String,
    pub dest_path: String,
    pub total_bytes: u64,
    pub bytes_done: u64,
    pub status: TransferItemStatus,
    pub source_blake3: Option<String>,
    pub dest_blake3: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferJob {
    pub id: String,
    pub mode: TransferMode,
    pub verify_after_copy: bool,
    pub conflict_policy: ConflictPolicy,
    pub status: TransferJobStatus,
    pub total_files: usize,
    pub completed_files: usize,
    pub failed_files: usize,
    pub skipped_files: usize,
    pub total_bytes: u64,
    pub bytes_done: u64,
    pub speed_bps: u64,
    pub current_file: Option<String>,
    pub created_at_ms: u64,
    pub items: Vec<TransferItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTransferRequest {
    pub sources: Vec<String>,
    pub dest_dir: String,
    pub mode: TransferMode,
    #[serde(default = "default_true")]
    pub verify_after_copy: bool,
    #[serde(default)]
    pub conflict_policy: ConflictPolicy,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TransferEvent {
    JobUpdated { job: TransferJob },
}
