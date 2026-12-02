export type VolumeKind =
  | "local_disk"
  | "removable_usb"
  | "network_mount"
  | "peer_drive"
  | "remote_server"
  | "cloud_drive"
  | "offline_catalog";

export interface VolumeInfo {
  id: string;
  label: string;
  mount_path: string;
  uri: string;
  kind: VolumeKind;
  fs_type: string;
  total_bytes: number;
  available_bytes: number;
  is_online: boolean;
  is_removable: boolean;
}

export type RedundancyLevel =
  | "unknown"
  | "red_one_copy"
  | "yellow_two_copies"
  | "green_three_plus";

export interface EntryBadges {
  redundancy: RedundancyLevel;
  copy_count: number;
  has_cloud: boolean;
  has_ai_md: boolean;
  has_par2: boolean;
  is_offline: boolean;
  share_mode?: string | null;
}

export interface FileEntry {
  name: string;
  uri: string;
  path: string;
  is_dir: boolean;
  is_archive: boolean;
  size: number;
  modified_ms: number;
  extension: string;
  readonly: boolean;
  blake3?: string | null;
  badges: EntryBadges;
}

export interface ListDirResponse {
  uri: string;
  parent_uri?: string | null;
  entries: FileEntry[];
}

export interface PreviewPayload {
  uri: string;
  name: string;
  size: number;
  mime_hint: string;
  is_text: boolean;
  text_preview?: string | null;
  truncated: boolean;
}

export type TransferMode = "copy" | "move";
export type ConflictPolicy = "overwrite_newer" | "overwrite" | "skip" | "rename";
export type TransferItemStatus = "pending" | "running" | "verifying" | "done" | "skipped" | "failed";
export type TransferJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "completed_with_errors"
  | "cancelled";

export interface TransferItem {
  id: string;
  source_path: string;
  dest_path: string;
  total_bytes: number;
  bytes_done: number;
  status: TransferItemStatus;
  source_blake3?: string | null;
  dest_blake3?: string | null;
  error?: string | null;
}

export interface TransferJob {
  id: string;
  mode: TransferMode;
  verify_after_copy: boolean;
  conflict_policy: ConflictPolicy;
  status: TransferJobStatus;
  total_files: number;
  completed_files: number;
  failed_files: number;
  skipped_files: number;
  total_bytes: number;
  bytes_done: number;
  speed_bps: number;
  current_file?: string | null;
  created_at_ms: number;
  items: TransferItem[];
}

export interface TransferEvent {
  type: "job_updated";
  job: TransferJob;
}

export interface DaemonConnection {
  url: string;
  token: string;
}

export interface CustomLocale {
  code: string;
  name: string;
  strings: Record<string, string>;
}

export interface DiagnosticsPayload {
  version: string;
  os: string;
  arch: string;
  total_jobs: number;
  active_jobs: number;
  locales_dir: string;
  recent_errors: Array<{
    job_id: string;
    source_path: string;
    error?: string | null;
  }>;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  description: string;
  left_uri: string;
  right_uri: string;
  show_hidden: boolean;
  theme: "dark" | "light";
  language: string;
  verify_after_copy: boolean;
  conflict_policy: ConflictPolicy;
  installed_apps: string[];
  pinned_widgets: string[];
  updated_at_ms: number;
}

export interface ReleaseEntryDto {
  tag: string;
  name: string;
  published_at: string;
  body: string;
  html_url: string;
  is_current: boolean;
  is_newer: boolean;
  is_older: boolean;
}

export interface UpdateStatusDto {
  current_version: string;
  target: string;
  repo: string;
  latest_version?: string | null;
  update_available: boolean;
  last_checked_ms: number;
  last_error?: string | null;
  releases: ReleaseEntryDto[];
}
