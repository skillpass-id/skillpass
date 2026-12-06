use anyhow::{Context, Result, bail};
use filepass_core::RedundancyLevel;
use rand::Rng;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{VaultManager, now_unix_ms};

fn ensure_column(conn: &Connection, table: &str, col: &str, col_def: &str) -> Result<()> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&pragma)?;
    let exists = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(std::result::Result::ok)
        .any(|name| name == col);
    if !exists {
        let alter = format!("ALTER TABLE {table} ADD COLUMN {col} {col_def}");
        conn.execute(&alter, [])?;
    }
    Ok(())
}

pub fn init_superapp_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            color TEXT NOT NULL DEFAULT '#2563eb',
            tags_json TEXT NOT NULL DEFAULT '[]',
            owner_email TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS project_folders (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            label TEXT NOT NULL,
            uri TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'local',
            drive_id TEXT NOT NULL DEFAULT '',
            machine_name TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_folders_project ON project_folders(project_id);
        CREATE TABLE IF NOT EXISTS project_tasks (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'todo',
            priority TEXT NOT NULL DEFAULT 'medium',
            assignee TEXT NOT NULL DEFAULT '',
            due_date TEXT NOT NULL DEFAULT '',
            attachments_json TEXT NOT NULL DEFAULT '[]',
            source_ref TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_tasks_project ON project_tasks(project_id);
        CREATE TABLE IF NOT EXISTS talk_channels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            topic TEXT NOT NULL DEFAULT '',
            kind TEXT NOT NULL DEFAULT 'channel',
            project_id TEXT NOT NULL DEFAULT '',
            linked_folder_uri TEXT NOT NULL DEFAULT '',
            participants_json TEXT NOT NULL DEFAULT '[]',
            meeting_notes TEXT NOT NULL DEFAULT '',
            whiteboard_json TEXT NOT NULL DEFAULT '[]',
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS talk_messages (
            id TEXT PRIMARY KEY,
            channel_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'text',
            body TEXT NOT NULL,
            translated_body TEXT NOT NULL DEFAULT '',
            lang TEXT NOT NULL DEFAULT 'hu',
            attachment_uri TEXT NOT NULL DEFAULT '',
            attachment_name TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_talk_messages_channel ON talk_messages(channel_id, created_at_ms ASC);
        CREATE TABLE IF NOT EXISTS remote_hosts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            peer_id TEXT NOT NULL DEFAULT '',
            host_os TEXT NOT NULL DEFAULT '',
            endpoint_url TEXT NOT NULL DEFAULT '',
            access_pin TEXT NOT NULL DEFAULT '',
            unattended_enabled INTEGER NOT NULL DEFAULT 0,
            kind TEXT NOT NULL DEFAULT 'desktop',
            notes TEXT NOT NULL DEFAULT '',
            last_seen_ms INTEGER NOT NULL DEFAULT 0,
            created_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS share_links (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            target_uri TEXT NOT NULL,
            target_name TEXT NOT NULL,
            permission TEXT NOT NULL DEFAULT 'download',
            password_hint TEXT NOT NULL DEFAULT '',
            expires_at_ms INTEGER NOT NULL DEFAULT 0,
            download_count INTEGER NOT NULL DEFAULT 0,
            max_downloads INTEGER NOT NULL DEFAULT 0,
            public_url TEXT NOT NULL,
            created_by TEXT NOT NULL DEFAULT '',
            revoked INTEGER NOT NULL DEFAULT 0,
            created_at_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_share_links_slug ON share_links(slug);
        CREATE TABLE IF NOT EXISTS contacts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            company TEXT NOT NULL DEFAULT '',
            role_tag TEXT NOT NULL DEFAULT 'colleague',
            skillpass_id TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'manual',
            notes TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tickets (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'support',
            priority TEXT NOT NULL DEFAULT 'medium',
            status TEXT NOT NULL DEFAULT 'open',
            body TEXT NOT NULL DEFAULT '',
            external_url TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL DEFAULT '',
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
        );
        ",
    )
    .context("Failed to initialize Super App schema")?;

    ensure_column(conn, "projects", "client_name", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "owner_name", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "start_date", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "due_date", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "budget", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "priority", "TEXT NOT NULL DEFAULT 'medium'")?;
    ensure_column(conn, "projects", "repository_url", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "projects", "members_json", "TEXT NOT NULL DEFAULT '[]'")?;

    ensure_column(conn, "project_tasks", "folder_uri", "TEXT NOT NULL DEFAULT ''")?;
    ensure_column(conn, "project_tasks", "checklist_json", "TEXT NOT NULL DEFAULT '[]'")?;

    Ok(())
}

// =========================================================================
// ProjectPass DTOs & Requests
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectFolderDto {
    pub id: String,
    pub project_id: String,
    pub label: String,
    pub uri: String,
    pub kind: String,
    pub drive_id: String,
    pub machine_name: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskAttachmentDto {
    pub name: String,
    pub uri: String,
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskChecklistItemDto {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectTaskDto {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub assignee: String,
    pub due_date: String,
    #[serde(default)]
    pub folder_uri: String,
    #[serde(default)]
    pub checklist: Vec<TaskChecklistItemDto>,
    pub attachments: Vec<TaskAttachmentDto>,
    pub source_ref: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectDto {
    pub id: String,
    pub name: String,
    pub description: String,
    pub status: String,
    pub color: String,
    pub tags: Vec<String>,
    pub owner_email: String,
    #[serde(default)]
    pub client_name: String,
    #[serde(default)]
    pub owner_name: String,
    #[serde(default)]
    pub start_date: String,
    #[serde(default)]
    pub due_date: String,
    #[serde(default)]
    pub budget: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub repository_url: String,
    #[serde(default)]
    pub members: Vec<String>,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
    pub folders: Vec<ProjectFolderDto>,
    pub tasks: Vec<ProjectTaskDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateProjectReq {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_active")]
    pub status: String,
    #[serde(default = "default_project_color")]
    pub color: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub owner_email: String,
    #[serde(default)]
    pub client_name: String,
    #[serde(default)]
    pub owner_name: String,
    #[serde(default)]
    pub start_date: String,
    #[serde(default)]
    pub due_date: String,
    #[serde(default)]
    pub budget: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub repository_url: String,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateProjectReq {
    pub name: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub color: Option<String>,
    pub tags: Option<Vec<String>>,
    pub owner_email: Option<String>,
    #[serde(default)]
    pub client_name: Option<String>,
    #[serde(default)]
    pub owner_name: Option<String>,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub budget: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub repository_url: Option<String>,
    #[serde(default)]
    pub members: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AddProjectFolderReq {
    pub label: String,
    pub uri: String,
    #[serde(default = "default_folder_kind")]
    pub kind: String,
    #[serde(default)]
    pub drive_id: String,
    #[serde(default)]
    pub machine_name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateProjectTaskReq {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_task_status")]
    pub status: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub assignee: String,
    #[serde(default)]
    pub due_date: String,
    #[serde(default)]
    pub folder_uri: String,
    #[serde(default)]
    pub checklist: Vec<TaskChecklistItemDto>,
    #[serde(default)]
    pub attachments: Vec<TaskAttachmentDto>,
    #[serde(default)]
    pub source_ref: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateProjectTaskReq {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub assignee: Option<String>,
    pub due_date: Option<String>,
    #[serde(default)]
    pub folder_uri: Option<String>,
    #[serde(default)]
    pub checklist: Option<Vec<TaskChecklistItemDto>>,
    pub attachments: Option<Vec<TaskAttachmentDto>>,
    pub source_ref: Option<String>,
}

fn default_active() -> String {
    "active".to_string()
}
fn default_project_color() -> String {
    "#2563eb".to_string()
}
fn default_folder_kind() -> String {
    "local".to_string()
}
fn default_task_status() -> String {
    "todo".to_string()
}
fn default_priority() -> String {
    "medium".to_string()
}

// =========================================================================
// TalkPass DTOs & Requests
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TalkChannelDto {
    pub id: String,
    pub name: String,
    pub topic: String,
    pub kind: String,
    pub project_id: String,
    pub linked_folder_uri: String,
    pub participants: Vec<String>,
    pub meeting_notes: String,
    pub whiteboard_strokes: Vec<serde_json::Value>,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TalkMessageDto {
    pub id: String,
    pub channel_id: String,
    pub sender: String,
    pub kind: String,
    pub body: String,
    pub translated_body: String,
    pub lang: String,
    pub attachment_uri: String,
    pub attachment_name: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTalkChannelReq {
    pub name: String,
    #[serde(default)]
    pub topic: String,
    #[serde(default = "default_channel_kind")]
    pub kind: String,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub linked_folder_uri: String,
    #[serde(default)]
    pub participants: Vec<String>,
    #[serde(default)]
    pub meeting_notes: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateTalkChannelReq {
    pub name: Option<String>,
    pub topic: Option<String>,
    pub kind: Option<String>,
    pub project_id: Option<String>,
    pub linked_folder_uri: Option<String>,
    pub participants: Option<Vec<String>>,
    pub meeting_notes: Option<String>,
    pub whiteboard_strokes: Option<Vec<serde_json::Value>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTalkMessageReq {
    pub sender: String,
    #[serde(default = "default_msg_kind")]
    pub kind: String,
    pub body: String,
    #[serde(default)]
    pub translated_body: String,
    #[serde(default = "default_lang_hu")]
    pub lang: String,
    #[serde(default)]
    pub attachment_uri: String,
    #[serde(default)]
    pub attachment_name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ConvertTalkReq {
    pub target: String, // "project" | "task"
    pub title: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConvertTalkResultDto {
    pub target: String,
    pub project: Option<ProjectDto>,
    pub task: Option<ProjectTaskDto>,
}

fn default_channel_kind() -> String {
    "channel".to_string()
}
fn default_msg_kind() -> String {
    "text".to_string()
}
fn default_lang_hu() -> String {
    "hu".to_string()
}

// =========================================================================
// RemotePass / NodePass, SharePass, ContactsPass, TicketsPass DTOs
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteHostDto {
    pub id: String,
    pub name: String,
    pub peer_id: String,
    pub host_os: String,
    pub endpoint_url: String,
    pub access_pin: String,
    pub unattended_enabled: bool,
    pub kind: String,
    pub notes: String,
    pub last_seen_ms: u64,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertRemoteHostReq {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub peer_id: String,
    #[serde(default)]
    pub host_os: String,
    #[serde(default)]
    pub endpoint_url: String,
    #[serde(default)]
    pub access_pin: String,
    #[serde(default)]
    pub unattended_enabled: bool,
    #[serde(default = "default_remote_kind")]
    pub kind: String,
    #[serde(default)]
    pub notes: String,
}

fn default_remote_kind() -> String {
    "desktop".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareLinkDto {
    pub id: String,
    pub slug: String,
    pub target_uri: String,
    pub target_name: String,
    pub permission: String,
    pub password_hint: String,
    pub expires_at_ms: u64,
    pub download_count: u64,
    pub max_downloads: u64,
    pub public_url: String,
    pub created_by: String,
    pub revoked: bool,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateShareLinkReq {
    pub target_uri: String,
    #[serde(default)]
    pub target_name: String,
    #[serde(default = "default_share_perm")]
    pub permission: String,
    #[serde(default)]
    pub password_hint: String,
    #[serde(default)]
    pub expires_in_hours: u64,
    #[serde(default)]
    pub max_downloads: u64,
}

fn default_share_perm() -> String {
    "download".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContactDto {
    pub id: String,
    pub name: String,
    pub email: String,
    pub phone: String,
    pub company: String,
    pub role_tag: String,
    pub skillpass_id: String,
    pub source: String,
    pub notes: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpsertContactReq {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub company: String,
    #[serde(default = "default_role_tag")]
    pub role_tag: String,
    #[serde(default)]
    pub skillpass_id: String,
    #[serde(default)]
    pub notes: String,
}

fn default_role_tag() -> String {
    "colleague".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TicketDto {
    pub id: String,
    pub title: String,
    pub category: String,
    pub priority: String,
    pub status: String,
    pub body: String,
    pub external_url: String,
    pub created_by: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTicketReq {
    pub title: String,
    #[serde(default = "default_ticket_cat")]
    pub category: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub external_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateTicketReq {
    pub title: Option<String>,
    pub category: Option<String>,
    pub priority: Option<String>,
    pub status: Option<String>,
    pub body: Option<String>,
    pub external_url: Option<String>,
}

fn default_ticket_cat() -> String {
    "support".to_string()
}

fn generate_pin() -> String {
    let mut rng = rand::rng();
    let num: u32 = rng.random_range(100_000..1_000_000);
    num.to_string()
}

fn generate_slug() -> String {
    const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut rng = rand::rng();
    let mut out = String::with_capacity(8);
    for _ in 0..8 {
        let idx = rng.random_range(0..ALPHABET.len());
        out.push(ALPHABET[idx] as char);
    }
    out
}

fn sanitize_slug_name(raw: &str) -> String {
    let s: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if s.is_empty() {
        generate_slug()
    } else {
        s
    }
}

impl VaultManager {
    // =====================================================================
    // ProjectPass CRUD
    // =====================================================================

    fn read_project_by_id(&self, conn: &Connection, id: &str) -> Result<Option<ProjectDto>> {
        let row = conn
            .query_row(
                "SELECT id, name, description, status, color, tags_json, owner_email,
                        client_name, owner_name, start_date, due_date, budget, priority, repository_url, members_json,
                        created_at_ms, updated_at_ms
                 FROM projects WHERE id = ?1",
                params![id],
                |r| {
                    let tags_raw: String = r.get(5)?;
                    let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
                    let members_raw: String = r.get(14)?;
                    let members: Vec<String> = serde_json::from_str(&members_raw).unwrap_or_default();
                    Ok((
                        (
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, String>(4)?,
                            tags,
                            r.get::<_, String>(6)?,
                        ),
                        (
                            r.get::<_, String>(7)?,
                            r.get::<_, String>(8)?,
                            r.get::<_, String>(9)?,
                            r.get::<_, String>(10)?,
                            r.get::<_, String>(11)?,
                            r.get::<_, String>(12)?,
                            r.get::<_, String>(13)?,
                            members,
                        ),
                        r.get::<_, i64>(15)? as u64,
                        r.get::<_, i64>(16)? as u64,
                    ))
                },
            )
            .optional()?;

        let Some((
            (id, name, description, status, color, tags, owner_email),
            (client_name, owner_name, start_date, due_date, budget, priority, repository_url, members),
            created_at_ms,
            updated_at_ms,
        )) = row
        else {
            return Ok(None);
        };

        let mut f_stmt = conn.prepare(
            "SELECT id, project_id, label, uri, kind, drive_id, machine_name, created_at_ms
             FROM project_folders WHERE project_id = ?1 ORDER BY created_at_ms ASC",
        )?;
        let folders = f_stmt
            .query_map(params![&id], |r| {
                Ok(ProjectFolderDto {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    label: r.get(2)?,
                    uri: r.get(3)?,
                    kind: r.get(4)?,
                    drive_id: r.get(5)?,
                    machine_name: r.get(6)?,
                    created_at_ms: r.get::<_, i64>(7)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let mut t_stmt = conn.prepare(
            "SELECT id, project_id, title, description, status, priority, assignee, due_date, folder_uri, checklist_json, attachments_json, source_ref, created_at_ms, updated_at_ms
             FROM project_tasks WHERE project_id = ?1 ORDER BY updated_at_ms DESC",
        )?;
        let tasks = t_stmt
            .query_map(params![&id], |r| {
                let chk_raw: String = r.get(9)?;
                let checklist: Vec<TaskChecklistItemDto> =
                    serde_json::from_str(&chk_raw).unwrap_or_default();
                let att_raw: String = r.get(10)?;
                let attachments: Vec<TaskAttachmentDto> =
                    serde_json::from_str(&att_raw).unwrap_or_default();
                Ok(ProjectTaskDto {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    title: r.get(2)?,
                    description: r.get(3)?,
                    status: r.get(4)?,
                    priority: r.get(5)?,
                    assignee: r.get(6)?,
                    due_date: r.get(7)?,
                    folder_uri: r.get(8)?,
                    checklist,
                    attachments,
                    source_ref: r.get(11)?,
                    created_at_ms: r.get::<_, i64>(12)? as u64,
                    updated_at_ms: r.get::<_, i64>(13)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        Ok(Some(ProjectDto {
            id,
            name,
            description,
            status,
            color,
            tags,
            owner_email,
            client_name,
            owner_name,
            start_date,
            due_date,
            budget,
            priority,
            repository_url,
            members,
            created_at_ms,
            updated_at_ms,
            folders,
            tasks,
        }))
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare("SELECT id FROM projects ORDER BY updated_at_ms DESC")?;
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(p) = self.read_project_by_id(&conn, &id)? {
                out.push(p);
            }
        }
        Ok(out)
    }

    pub fn create_project(&self, req: CreateProjectReq) -> Result<ProjectDto> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            bail!("Project name cannot be empty");
        }
        let id = format!("prj_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let owner = if req.owner_email.trim().is_empty() {
            self.get_skillpass_auth().account_email
        } else {
            req.owner_email.trim().to_string()
        };
        let tags_json = serde_json::to_string(&req.tags)?;
        let members_json = serde_json::to_string(&req.members)?;
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO projects (id, name, description, status, color, tags_json, owner_email, client_name, owner_name, start_date, due_date, budget, priority, repository_url, members_json, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                &id,
                &name,
                req.description,
                req.status,
                req.color,
                &tags_json,
                &owner,
                req.client_name,
                req.owner_name,
                req.start_date,
                req.due_date,
                req.budget,
                req.priority,
                req.repository_url,
                &members_json,
                now as i64,
                now as i64,
            ],
        )?;
        self.read_project_by_id(&conn, &id)?
            .context("Created project missing")
    }

    pub fn update_project(&self, id: &str, req: UpdateProjectReq) -> Result<ProjectDto> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let existing = self
            .read_project_by_id(&conn, id)?
            .with_context(|| format!("Project {id} not found"))?;
        let name = req
            .name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(existing.name);
        let description = req.description.unwrap_or(existing.description);
        let status = req.status.unwrap_or(existing.status);
        let color = req.color.unwrap_or(existing.color);
        let tags = req.tags.unwrap_or(existing.tags);
        let owner_email = req.owner_email.unwrap_or(existing.owner_email);
        let client_name = req.client_name.unwrap_or(existing.client_name);
        let owner_name = req.owner_name.unwrap_or(existing.owner_name);
        let start_date = req.start_date.unwrap_or(existing.start_date);
        let due_date = req.due_date.unwrap_or(existing.due_date);
        let budget = req.budget.unwrap_or(existing.budget);
        let priority = req.priority.unwrap_or(existing.priority);
        let repository_url = req.repository_url.unwrap_or(existing.repository_url);
        let members = req.members.unwrap_or(existing.members);
        let now = now_unix_ms();
        conn.execute(
            "UPDATE projects SET name=?1, description=?2, status=?3, color=?4, tags_json=?5, owner_email=?6, client_name=?7, owner_name=?8, start_date=?9, due_date=?10, budget=?11, priority=?12, repository_url=?13, members_json=?14, updated_at_ms=?15 WHERE id=?16",
            params![
                name,
                description,
                status,
                color,
                serde_json::to_string(&tags)?,
                owner_email,
                client_name,
                owner_name,
                start_date,
                due_date,
                budget,
                priority,
                repository_url,
                serde_json::to_string(&members)?,
                now as i64,
                id,
            ],
        )?;
        self.read_project_by_id(&conn, id)?
            .context("Updated project missing")
    }

    pub fn delete_project(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute("DELETE FROM project_folders WHERE project_id=?1", params![id])?;
        conn.execute("DELETE FROM project_tasks WHERE project_id=?1", params![id])?;
        let rows = conn.execute("DELETE FROM projects WHERE id=?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn add_project_folder(
        &self,
        project_id: &str,
        req: AddProjectFolderReq,
    ) -> Result<ProjectFolderDto> {
        let uri = req.uri.trim().to_string();
        if uri.is_empty() {
            bail!("Folder URI cannot be empty");
        }
        let label = if req.label.trim().is_empty() {
            uri.clone()
        } else {
            req.label.trim().to_string()
        };
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM projects WHERE id=?1",
            params![project_id],
            |r| r.get(0),
        )?;
        if exists == 0 {
            bail!("Project {project_id} not found");
        }
        let id = format!("pf_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        conn.execute(
            "INSERT INTO project_folders (id, project_id, label, uri, kind, drive_id, machine_name, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                &id,
                project_id,
                &label,
                &uri,
                req.kind,
                req.drive_id,
                req.machine_name,
                now as i64
            ],
        )?;
        conn.execute(
            "UPDATE projects SET updated_at_ms=?1 WHERE id=?2",
            params![now as i64, project_id],
        )?;
        Ok(ProjectFolderDto {
            id,
            project_id: project_id.to_string(),
            label,
            uri,
            kind: req.kind,
            drive_id: req.drive_id,
            machine_name: req.machine_name,
            created_at_ms: now,
        })
    }

    pub fn delete_project_folder(&self, project_id: &str, folder_id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute(
            "DELETE FROM project_folders WHERE project_id=?1 AND id=?2",
            params![project_id, folder_id],
        )?;
        Ok(rows > 0)
    }

    pub fn create_project_task(
        &self,
        project_id: &str,
        req: CreateProjectTaskReq,
    ) -> Result<ProjectTaskDto> {
        let title = req.title.trim().to_string();
        if title.is_empty() {
            bail!("Task title cannot be empty");
        }
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM projects WHERE id=?1",
            params![project_id],
            |r| r.get(0),
        )?;
        if exists == 0 {
            bail!("Project {project_id} not found");
        }
        let id = format!("tsk_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let chk_json = serde_json::to_string(&req.checklist)?;
        let att_json = serde_json::to_string(&req.attachments)?;
        conn.execute(
            "INSERT INTO project_tasks (id, project_id, title, description, status, priority, assignee, due_date, folder_uri, checklist_json, attachments_json, source_ref, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                &id,
                project_id,
                &title,
                req.description,
                req.status,
                req.priority,
                req.assignee,
                req.due_date,
                req.folder_uri,
                &chk_json,
                &att_json,
                req.source_ref,
                now as i64,
                now as i64,
            ],
        )?;
        conn.execute(
            "UPDATE projects SET updated_at_ms=?1 WHERE id=?2",
            params![now as i64, project_id],
        )?;
        Ok(ProjectTaskDto {
            id,
            project_id: project_id.to_string(),
            title,
            description: req.description,
            status: req.status,
            priority: req.priority,
            assignee: req.assignee,
            due_date: req.due_date,
            folder_uri: req.folder_uri,
            checklist: req.checklist,
            attachments: req.attachments,
            source_ref: req.source_ref,
            created_at_ms: now,
            updated_at_ms: now,
        })
    }

    pub fn update_project_task(
        &self,
        project_id: &str,
        task_id: &str,
        req: UpdateProjectTaskReq,
    ) -> Result<ProjectTaskDto> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let cur = conn
            .query_row(
                "SELECT id, project_id, title, description, status, priority, assignee, due_date, folder_uri, checklist_json, attachments_json, source_ref, created_at_ms, updated_at_ms
                 FROM project_tasks WHERE project_id=?1 AND id=?2",
                params![project_id, task_id],
                |r| {
                    let chk_raw: String = r.get(9)?;
                    let att_raw: String = r.get(10)?;
                    Ok(ProjectTaskDto {
                        id: r.get(0)?,
                        project_id: r.get(1)?,
                        title: r.get(2)?,
                        description: r.get(3)?,
                        status: r.get(4)?,
                        priority: r.get(5)?,
                        assignee: r.get(6)?,
                        due_date: r.get(7)?,
                        folder_uri: r.get(8)?,
                        checklist: serde_json::from_str(&chk_raw).unwrap_or_default(),
                        attachments: serde_json::from_str(&att_raw).unwrap_or_default(),
                        source_ref: r.get(11)?,
                        created_at_ms: r.get::<_, i64>(12)? as u64,
                        updated_at_ms: r.get::<_, i64>(13)? as u64,
                    })
                },
            )
            .optional()?
            .with_context(|| format!("Task {task_id} not found in project {project_id}"))?;

        let now = now_unix_ms();
        let updated = ProjectTaskDto {
            id: cur.id,
            project_id: cur.project_id,
            title: req
                .title
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(cur.title),
            description: req.description.unwrap_or(cur.description),
            status: req.status.unwrap_or(cur.status),
            priority: req.priority.unwrap_or(cur.priority),
            assignee: req.assignee.unwrap_or(cur.assignee),
            due_date: req.due_date.unwrap_or(cur.due_date),
            folder_uri: req.folder_uri.unwrap_or(cur.folder_uri),
            checklist: req.checklist.unwrap_or(cur.checklist),
            attachments: req.attachments.unwrap_or(cur.attachments),
            source_ref: req.source_ref.unwrap_or(cur.source_ref),
            created_at_ms: cur.created_at_ms,
            updated_at_ms: now,
        };
        conn.execute(
            "UPDATE project_tasks SET title=?1, description=?2, status=?3, priority=?4, assignee=?5, due_date=?6, folder_uri=?7, checklist_json=?8, attachments_json=?9, source_ref=?10, updated_at_ms=?11 WHERE project_id=?12 AND id=?13",
            params![
                &updated.title,
                &updated.description,
                &updated.status,
                &updated.priority,
                &updated.assignee,
                &updated.due_date,
                &updated.folder_uri,
                serde_json::to_string(&updated.checklist)?,
                serde_json::to_string(&updated.attachments)?,
                &updated.source_ref,
                now as i64,
                project_id,
                task_id,
            ],
        )?;
        conn.execute(
            "UPDATE projects SET updated_at_ms=?1 WHERE id=?2",
            params![now as i64, project_id],
        )?;
        Ok(updated)
    }

    pub fn delete_project_task(&self, project_id: &str, task_id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute(
            "DELETE FROM project_tasks WHERE project_id=?1 AND id=?2",
            params![project_id, task_id],
        )?;
        Ok(rows > 0)
    }

    // =====================================================================
    // TalkPass CRUD & Conversion
    // =====================================================================

    fn map_talk_channel(r: &rusqlite::Row<'_>) -> rusqlite::Result<TalkChannelDto> {
        let p_raw: String = r.get(6)?;
        let wb_raw: String = r.get(8)?;
        Ok(TalkChannelDto {
            id: r.get(0)?,
            name: r.get(1)?,
            topic: r.get(2)?,
            kind: r.get(3)?,
            project_id: r.get(4)?,
            linked_folder_uri: r.get(5)?,
            participants: serde_json::from_str(&p_raw).unwrap_or_default(),
            meeting_notes: r.get(7)?,
            whiteboard_strokes: serde_json::from_str(&wb_raw).unwrap_or_default(),
            created_at_ms: r.get::<_, i64>(9)? as u64,
            updated_at_ms: r.get::<_, i64>(10)? as u64,
        })
    }

    pub fn list_talk_channels(&self) -> Result<Vec<TalkChannelDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let count: i64 =
            conn.query_row("SELECT COUNT(*) FROM talk_channels", [], |r| r.get(0))?;
        if count == 0 {
            let now = now_unix_ms();
            let id = "chn_general".to_string();
            conn.execute(
                "INSERT INTO talk_channels (id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms)
                 VALUES (?1, ?2, ?3, 'channel', '', '', ?4, ?5, '[]', ?6, ?7)",
                params![
                    &id,
                    "Általános · SkillPass Space",
                    "Csapatkommunikáció, élő hangátírás, fájlmegosztás és whiteboard",
                    serde_json::to_string(&vec!["Te"])?,
                    "# Megbeszélés jegyzet\n\n- Kattints a diktálás / hangátírás ikonra a beszélőkhöz kötött jegyzeteléshez.\n- A beszélgetést 1 kattintással ProjectPass projektté vagy feladattá alakíthatod.",
                    now as i64,
                    now as i64,
                ],
            )?;
        }
        let mut stmt = conn.prepare(
            "SELECT id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms
             FROM talk_channels ORDER BY updated_at_ms DESC",
        )?;
        let out = stmt
            .query_map([], Self::map_talk_channel)?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(out)
    }

    pub fn create_talk_channel(&self, req: CreateTalkChannelReq) -> Result<TalkChannelDto> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            bail!("Channel name cannot be empty");
        }
        let id = format!("chn_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO talk_channels (id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, '[]', ?9, ?10)",
            params![
                &id,
                &name,
                req.topic,
                req.kind,
                req.project_id,
                req.linked_folder_uri,
                serde_json::to_string(&req.participants)?,
                req.meeting_notes,
                now as i64,
                now as i64,
            ],
        )?;
        conn.query_row(
            "SELECT id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms
             FROM talk_channels WHERE id=?1",
            params![&id],
            Self::map_talk_channel,
        )
        .map_err(Into::into)
    }

    pub fn update_talk_channel(&self, id: &str, req: UpdateTalkChannelReq) -> Result<TalkChannelDto> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let cur = conn
            .query_row(
                "SELECT id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms
                 FROM talk_channels WHERE id=?1",
                params![id],
                Self::map_talk_channel,
            )
            .optional()?
            .with_context(|| format!("Talk channel {id} not found"))?;
        let now = now_unix_ms();
        let updated = TalkChannelDto {
            id: cur.id,
            name: req
                .name
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(cur.name),
            topic: req.topic.unwrap_or(cur.topic),
            kind: req.kind.unwrap_or(cur.kind),
            project_id: req.project_id.unwrap_or(cur.project_id),
            linked_folder_uri: req.linked_folder_uri.unwrap_or(cur.linked_folder_uri),
            participants: req.participants.unwrap_or(cur.participants),
            meeting_notes: req.meeting_notes.unwrap_or(cur.meeting_notes),
            whiteboard_strokes: req.whiteboard_strokes.unwrap_or(cur.whiteboard_strokes),
            created_at_ms: cur.created_at_ms,
            updated_at_ms: now,
        };
        conn.execute(
            "UPDATE talk_channels SET name=?1, topic=?2, kind=?3, project_id=?4, linked_folder_uri=?5, participants_json=?6, meeting_notes=?7, whiteboard_json=?8, updated_at_ms=?9 WHERE id=?10",
            params![
                &updated.name,
                &updated.topic,
                &updated.kind,
                &updated.project_id,
                &updated.linked_folder_uri,
                serde_json::to_string(&updated.participants)?,
                &updated.meeting_notes,
                serde_json::to_string(&updated.whiteboard_strokes)?,
                now as i64,
                id,
            ],
        )?;
        Ok(updated)
    }

    pub fn delete_talk_channel(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute("DELETE FROM talk_messages WHERE channel_id=?1", params![id])?;
        let rows = conn.execute("DELETE FROM talk_channels WHERE id=?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn list_talk_messages(&self, channel_id: &str) -> Result<Vec<TalkMessageDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT id, channel_id, sender, kind, body, translated_body, lang, attachment_uri, attachment_name, created_at_ms
             FROM talk_messages WHERE channel_id=?1 ORDER BY created_at_ms ASC LIMIT 400",
        )?;
        let out = stmt
            .query_map(params![channel_id], |r| {
                Ok(TalkMessageDto {
                    id: r.get(0)?,
                    channel_id: r.get(1)?,
                    sender: r.get(2)?,
                    kind: r.get(3)?,
                    body: r.get(4)?,
                    translated_body: r.get(5)?,
                    lang: r.get(6)?,
                    attachment_uri: r.get(7)?,
                    attachment_name: r.get(8)?,
                    created_at_ms: r.get::<_, i64>(9)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(out)
    }

    pub fn add_talk_message(
        &self,
        channel_id: &str,
        req: CreateTalkMessageReq,
    ) -> Result<TalkMessageDto> {
        if req.body.trim().is_empty() && req.attachment_uri.trim().is_empty() {
            bail!("Message body and attachment cannot both be empty");
        }
        let sender = if req.sender.trim().is_empty() {
            "Felhasználó".to_string()
        } else {
            req.sender.trim().to_string()
        };
        let id = format!("msg_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM talk_channels WHERE id=?1",
            params![channel_id],
            |r| r.get(0),
        )?;
        if exists == 0 {
            bail!("Talk channel {channel_id} not found");
        }
        conn.execute(
            "INSERT INTO talk_messages (id, channel_id, sender, kind, body, translated_body, lang, attachment_uri, attachment_name, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                &id,
                channel_id,
                &sender,
                req.kind,
                req.body,
                req.translated_body,
                req.lang,
                req.attachment_uri,
                req.attachment_name,
                now as i64,
            ],
        )?;
        conn.execute(
            "UPDATE talk_channels SET updated_at_ms=?1 WHERE id=?2",
            params![now as i64, channel_id],
        )?;
        Ok(TalkMessageDto {
            id,
            channel_id: channel_id.to_string(),
            sender,
            kind: req.kind,
            body: req.body,
            translated_body: req.translated_body,
            lang: req.lang,
            attachment_uri: req.attachment_uri,
            attachment_name: req.attachment_name,
            created_at_ms: now,
        })
    }

    pub fn convert_talk_channel(
        &self,
        channel_id: &str,
        req: ConvertTalkReq,
    ) -> Result<ConvertTalkResultDto> {
        let chn = {
            let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
            conn.query_row(
                "SELECT id, name, topic, kind, project_id, linked_folder_uri, participants_json, meeting_notes, whiteboard_json, created_at_ms, updated_at_ms
                 FROM talk_channels WHERE id=?1",
                params![channel_id],
                Self::map_talk_channel,
            )
            .optional()?
            .with_context(|| format!("Talk channel {channel_id} not found"))?
        };
        let msgs = self.list_talk_messages(channel_id)?;

        let mut md = String::new();
        if !chn.topic.trim().is_empty() {
            md.push_str(&format!("## Téma\n{}\n\n", chn.topic));
        }
        if !chn.meeting_notes.trim().is_empty() {
            md.push_str(&format!("## Jegyzetek\n{}\n\n", chn.meeting_notes));
        }
        if !msgs.is_empty() {
            md.push_str("## Beszélgetés & Hangátirat kivonat\n");
            for m in msgs.iter().rev().take(25).collect::<Vec<_>>().into_iter().rev() {
                md.push_str(&format!("- **{}** ({}): {}\n", m.sender, m.kind, m.body));
            }
        }
        let attachments: Vec<TaskAttachmentDto> = msgs
            .iter()
            .filter(|m| !m.attachment_uri.trim().is_empty())
            .map(|m| TaskAttachmentDto {
                name: if m.attachment_name.is_empty() {
                    m.attachment_uri.clone()
                } else {
                    m.attachment_name.clone()
                },
                uri: m.attachment_uri.clone(),
                kind: "talkpass".to_string(),
            })
            .collect();

        let title = req
            .title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| chn.name.clone());

        if req.target == "task" {
            let target_pid = if let Some(pid) = req.project_id.filter(|s| !s.trim().is_empty()) {
                pid
            } else if !chn.project_id.is_empty() {
                chn.project_id.clone()
            } else {
                let created = self.create_project(CreateProjectReq {
                    name: format!("TalkPass · {}", chn.name),
                    description: chn.topic.clone(),
                    status: "active".to_string(),
                    color: "#7c3aed".to_string(),
                    tags: vec!["talkpass".to_string()],
                    owner_email: String::new(),
                    client_name: String::new(),
                    owner_name: String::new(),
                    start_date: String::new(),
                    due_date: String::new(),
                    budget: String::new(),
                    priority: "medium".to_string(),
                    repository_url: String::new(),
                    members: chn.participants.clone(),
                })?;
                created.id
            };

            let task = self.create_project_task(
                &target_pid,
                CreateProjectTaskReq {
                    title,
                    description: md,
                    status: "todo".to_string(),
                    priority: "medium".to_string(),
                    assignee: chn.participants.first().cloned().unwrap_or_default(),
                    due_date: String::new(),
                    folder_uri: chn.linked_folder_uri.clone(),
                    checklist: Vec::new(),
                    attachments,
                    source_ref: format!("talkpass:{channel_id}"),
                },
            )?;
            return Ok(ConvertTalkResultDto {
                target: "task".to_string(),
                project: None,
                task: Some(task),
            });
        }

        let created_project = self.create_project(CreateProjectReq {
            name: title,
            description: md,
            status: "active".to_string(),
            color: "#2563eb".to_string(),
            tags: vec!["talkpass".to_string()],
            owner_email: String::new(),
            client_name: String::new(),
            owner_name: String::new(),
            start_date: String::new(),
            due_date: String::new(),
            budget: String::new(),
            priority: "medium".to_string(),
            repository_url: String::new(),
            members: chn.participants.clone(),
        })?;

        if !chn.linked_folder_uri.trim().is_empty() {
            let _ = self.add_project_folder(
                &created_project.id,
                AddProjectFolderReq {
                    label: "TalkPass mappa".to_string(),
                    uri: chn.linked_folder_uri.clone(),
                    kind: "local".to_string(),
                    drive_id: String::new(),
                    machine_name: String::new(),
                },
            );
        }
        if !attachments.is_empty() {
            let _ = self.create_project_task(
                &created_project.id,
                CreateProjectTaskReq {
                    title: "Megosztott fájlok a megbeszélésből".to_string(),
                    description: "A TalkPass szobából automatikusan csatolt fájlok.".to_string(),
                    status: "todo".to_string(),
                    priority: "medium".to_string(),
                    assignee: String::new(),
                    due_date: String::new(),
                    folder_uri: chn.linked_folder_uri.clone(),
                    checklist: Vec::new(),
                    attachments,
                    source_ref: format!("talkpass:{channel_id}"),
                },
            );
        }
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "UPDATE talk_channels SET project_id=?1 WHERE id=?2",
            params![&created_project.id, channel_id],
        )?;
        let full = self.read_project_by_id(&conn, &created_project.id)?;
        Ok(ConvertTalkResultDto {
            target: "project".to_string(),
            project: full,
            task: None,
        })
    }

    // =====================================================================
    // RemotePass / NodePass CRUD
    // =====================================================================

    pub fn list_remote_hosts(&self) -> Result<Vec<RemoteHostDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT id, name, peer_id, host_os, endpoint_url, access_pin, unattended_enabled, kind, notes, last_seen_ms, created_at_ms
             FROM remote_hosts ORDER BY created_at_ms DESC",
        )?;
        let out = stmt
            .query_map([], |r| {
                Ok(RemoteHostDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    peer_id: r.get(2)?,
                    host_os: r.get(3)?,
                    endpoint_url: r.get(4)?,
                    access_pin: r.get(5)?,
                    unattended_enabled: r.get::<_, i64>(6)? != 0,
                    kind: r.get(7)?,
                    notes: r.get(8)?,
                    last_seen_ms: r.get::<_, i64>(9)? as u64,
                    created_at_ms: r.get::<_, i64>(10)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(out)
    }

    pub fn upsert_remote_host(&self, req: UpsertRemoteHostReq) -> Result<RemoteHostDto> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            bail!("Host name cannot be empty");
        }
        let id = req
            .id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("rmt_{}", Uuid::new_v4().simple()));
        let pin = if req.access_pin.trim().is_empty() {
            generate_pin()
        } else {
            req.access_pin.trim().to_string()
        };
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO remote_hosts (id, name, peer_id, host_os, endpoint_url, access_pin, unattended_enabled, kind, notes, last_seen_ms, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
               name=excluded.name,
               peer_id=excluded.peer_id,
               host_os=excluded.host_os,
               endpoint_url=excluded.endpoint_url,
               access_pin=excluded.access_pin,
               unattended_enabled=excluded.unattended_enabled,
               kind=excluded.kind,
               notes=excluded.notes,
               last_seen_ms=excluded.last_seen_ms",
            params![
                &id,
                &name,
                req.peer_id,
                req.host_os,
                req.endpoint_url,
                &pin,
                if req.unattended_enabled { 1i64 } else { 0i64 },
                req.kind,
                req.notes,
                now as i64,
                now as i64,
            ],
        )?;
        Ok(RemoteHostDto {
            id,
            name,
            peer_id: req.peer_id,
            host_os: req.host_os,
            endpoint_url: req.endpoint_url,
            access_pin: pin,
            unattended_enabled: req.unattended_enabled,
            kind: req.kind,
            notes: req.notes,
            last_seen_ms: now,
            created_at_ms: now,
        })
    }

    pub fn delete_remote_host(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute("DELETE FROM remote_hosts WHERE id=?1", params![id])?;
        Ok(rows > 0)
    }

    pub fn rotate_remote_host_pin(&self, id: &str) -> Result<RemoteHostDto> {
        let pin = generate_pin();
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute(
            "UPDATE remote_hosts SET access_pin=?1, last_seen_ms=?2 WHERE id=?3",
            params![&pin, now as i64, id],
        )?;
        if rows == 0 {
            bail!("Remote host {id} not found");
        }
        conn.query_row(
            "SELECT id, name, peer_id, host_os, endpoint_url, access_pin, unattended_enabled, kind, notes, last_seen_ms, created_at_ms
             FROM remote_hosts WHERE id=?1",
            params![id],
            |r| {
                Ok(RemoteHostDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    peer_id: r.get(2)?,
                    host_os: r.get(3)?,
                    endpoint_url: r.get(4)?,
                    access_pin: r.get(5)?,
                    unattended_enabled: r.get::<_, i64>(6)? != 0,
                    kind: r.get(7)?,
                    notes: r.get(8)?,
                    last_seen_ms: r.get::<_, i64>(9)? as u64,
                    created_at_ms: r.get::<_, i64>(10)? as u64,
                })
            },
        )
        .map_err(Into::into)
    }

    // =====================================================================
    // SharePass CRUD (shr.skillpass.space + local /s/{slug})
    // =====================================================================

    pub fn list_share_links(&self) -> Result<Vec<ShareLinkDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT id, slug, target_uri, target_name, permission, password_hint, expires_at_ms, download_count, max_downloads, public_url, created_by, revoked, created_at_ms
             FROM share_links ORDER BY created_at_ms DESC",
        )?;
        let out = stmt
            .query_map([], |r| {
                Ok(ShareLinkDto {
                    id: r.get(0)?,
                    slug: r.get(1)?,
                    target_uri: r.get(2)?,
                    target_name: r.get(3)?,
                    permission: r.get(4)?,
                    password_hint: r.get(5)?,
                    expires_at_ms: r.get::<_, i64>(6)? as u64,
                    download_count: r.get::<_, i64>(7)? as u64,
                    max_downloads: r.get::<_, i64>(8)? as u64,
                    public_url: r.get(9)?,
                    created_by: r.get(10)?,
                    revoked: r.get::<_, i64>(11)? != 0,
                    created_at_ms: r.get::<_, i64>(12)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(out)
    }

    pub fn create_share_link(&self, req: CreateShareLinkReq) -> Result<ShareLinkDto> {
        let uri = req.target_uri.trim().to_string();
        if uri.is_empty() {
            bail!("Target URI cannot be empty");
        }
        let target_name = if req.target_name.trim().is_empty() {
            uri.rsplit(['/', '\\'])
                .next()
                .unwrap_or("file")
                .to_string()
        } else {
            req.target_name.trim().to_string()
        };
        let slug = sanitize_slug_name(&generate_slug());
        let id = format!("shr_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let expires_at_ms = if req.expires_in_hours > 0 {
            now.saturating_add(req.expires_in_hours * 3_600_000)
        } else {
            0
        };
        let public_url = format!("https://shr.skillpass.space/{slug}");
        let created_by = self.get_skillpass_auth().account_email;
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO share_links (id, slug, target_uri, target_name, permission, password_hint, expires_at_ms, download_count, max_downloads, public_url, created_by, revoked, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, 0, ?11)",
            params![
                &id,
                &slug,
                &uri,
                &target_name,
                req.permission,
                req.password_hint,
                expires_at_ms as i64,
                req.max_downloads as i64,
                &public_url,
                &created_by,
                now as i64,
            ],
        )?;
        Ok(ShareLinkDto {
            id,
            slug,
            target_uri: uri,
            target_name,
            permission: req.permission,
            password_hint: req.password_hint,
            expires_at_ms,
            download_count: 0,
            max_downloads: req.max_downloads,
            public_url,
            created_by,
            revoked: false,
            created_at_ms: now,
        })
    }

    pub fn revoke_share_link(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute(
            "UPDATE share_links SET revoked=1 WHERE id=?1",
            params![id],
        )?;
        Ok(rows > 0)
    }

    pub fn resolve_and_increment_share_slug(&self, slug: &str) -> Result<Option<ShareLinkDto>> {
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let item = conn
            .query_row(
                "SELECT id, slug, target_uri, target_name, permission, password_hint, expires_at_ms, download_count, max_downloads, public_url, created_by, revoked, created_at_ms
                 FROM share_links WHERE slug=?1",
                params![slug],
                |r| {
                    Ok(ShareLinkDto {
                        id: r.get(0)?,
                        slug: r.get(1)?,
                        target_uri: r.get(2)?,
                        target_name: r.get(3)?,
                        permission: r.get(4)?,
                        password_hint: r.get(5)?,
                        expires_at_ms: r.get::<_, i64>(6)? as u64,
                        download_count: r.get::<_, i64>(7)? as u64,
                        max_downloads: r.get::<_, i64>(8)? as u64,
                        public_url: r.get(9)?,
                        created_by: r.get(10)?,
                        revoked: r.get::<_, i64>(11)? != 0,
                        created_at_ms: r.get::<_, i64>(12)? as u64,
                    })
                },
            )
            .optional()?;

        let Some(mut link) = item else {
            return Ok(None);
        };
        if link.revoked {
            return Ok(None);
        }
        if link.expires_at_ms > 0 && now > link.expires_at_ms {
            return Ok(None);
        }
        if link.max_downloads > 0 && link.download_count >= link.max_downloads {
            return Ok(None);
        }

        conn.execute(
            "UPDATE share_links SET download_count = download_count + 1 WHERE id=?1",
            params![&link.id],
        )?;
        link.download_count += 1;
        Ok(Some(link))
    }

    // =====================================================================
    // ContactsPass CRUD (+ DriveSightings & SkillPass.ID auto-merge)
    // =====================================================================

    pub fn list_contacts(&self) -> Result<Vec<ContactDto>> {
        let auth = self.get_skillpass_auth();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT id, name, email, phone, company, role_tag, skillpass_id, source, notes, created_at_ms
             FROM contacts ORDER BY name ASC",
        )?;
        let mut out = stmt
            .query_map([], |r| {
                Ok(ContactDto {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    email: r.get(2)?,
                    phone: r.get(3)?,
                    company: r.get(4)?,
                    role_tag: r.get(5)?,
                    skillpass_id: r.get(6)?,
                    source: r.get(7)?,
                    notes: r.get(8)?,
                    created_at_ms: r.get::<_, i64>(9)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let mut seen_keys: std::collections::HashSet<String> = out
            .iter()
            .flat_map(|c| {
                [c.email.to_lowercase(), c.skillpass_id.to_lowercase()]
                    .into_iter()
                    .filter(|s| !s.is_empty())
            })
            .collect();

        if auth.connected && !auth.account_email.trim().is_empty() {
            let key = auth.account_email.to_lowercase();
            if !seen_keys.contains(&key) {
                seen_keys.insert(key);
                out.push(ContactDto {
                    id: format!("sp_{}", auth.subject_id),
                    name: auth.account_email.split('@').next().unwrap_or(&auth.account_email).to_string(),
                    email: auth.account_email.clone(),
                    phone: String::new(),
                    company: auth.org_id.clone(),
                    role_tag: "colleague".to_string(),
                    skillpass_id: auth.subject_id.clone(),
                    source: "skillpass.id".to_string(),
                    notes: "Saját aktív SkillPass.ID fiók".to_string(),
                    created_at_ms: 0,
                });
            }
        }

        let mut ds_stmt = conn.prepare(
            "SELECT DISTINCT user_sub, user_label, device_name, MAX(seen_at_ms)
             FROM drive_sightings
             WHERE TRIM(user_sub) != '' OR TRIM(user_label) != ''
             GROUP BY user_sub, user_label, device_name
             LIMIT 100",
        )?;
        let sightings = ds_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)? as u64,
            ))
        })?;
        for row in sightings.flatten() {
            let (sub, label, device, seen_ms) = row;
            let k = if !sub.trim().is_empty() {
                sub.trim().to_lowercase()
            } else {
                label.trim().to_lowercase()
            };
            if k.is_empty() || seen_keys.contains(&k) {
                continue;
            }
            seen_keys.insert(k.clone());
            out.push(ContactDto {
                id: format!("drv_{}", k.chars().take(16).collect::<String>()),
                name: if label.trim().is_empty() { sub.clone() } else { label.clone() },
                email: if label.contains('@') { label } else { String::new() },
                phone: String::new(),
                company: device.clone(),
                role_tag: "colleague".to_string(),
                skillpass_id: sub,
                source: "drivepass".to_string(),
                notes: format!("Észlelve meghajtón / gépen: {device}"),
                created_at_ms: seen_ms,
            });
        }

        Ok(out)
    }

    pub fn upsert_contact(&self, req: UpsertContactReq) -> Result<ContactDto> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            bail!("Contact name cannot be empty");
        }
        let id = req
            .id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("cnt_{}", Uuid::new_v4().simple()));
        let now = now_unix_ms();
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO contacts (id, name, email, phone, company, role_tag, skillpass_id, source, notes, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'manual', ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
               name=excluded.name,
               email=excluded.email,
               phone=excluded.phone,
               company=excluded.company,
               role_tag=excluded.role_tag,
               skillpass_id=excluded.skillpass_id,
               notes=excluded.notes",
            params![
                &id,
                &name,
                req.email,
                req.phone,
                req.company,
                req.role_tag,
                req.skillpass_id,
                req.notes,
                now as i64,
            ],
        )?;
        Ok(ContactDto {
            id,
            name,
            email: req.email,
            phone: req.phone,
            company: req.company,
            role_tag: req.role_tag,
            skillpass_id: req.skillpass_id,
            source: "manual".to_string(),
            notes: req.notes,
            created_at_ms: now,
        })
    }

    pub fn delete_contact(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute("DELETE FROM contacts WHERE id=?1", params![id])?;
        Ok(rows > 0)
    }

    // =====================================================================
    // TicketsPass CRUD
    // =====================================================================

    pub fn list_tickets(&self) -> Result<Vec<TicketDto>> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT id, title, category, priority, status, body, external_url, created_by, created_at_ms, updated_at_ms
             FROM tickets ORDER BY updated_at_ms DESC",
        )?;
        let out = stmt
            .query_map([], |r| {
                Ok(TicketDto {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    category: r.get(2)?,
                    priority: r.get(3)?,
                    status: r.get(4)?,
                    body: r.get(5)?,
                    external_url: r.get(6)?,
                    created_by: r.get(7)?,
                    created_at_ms: r.get::<_, i64>(8)? as u64,
                    updated_at_ms: r.get::<_, i64>(9)? as u64,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(out)
    }

    pub fn create_ticket(&self, req: CreateTicketReq) -> Result<TicketDto> {
        let title = req.title.trim().to_string();
        if title.is_empty() {
            bail!("Ticket title cannot be empty");
        }
        let id = format!("tkt_{}", Uuid::new_v4().simple());
        let now = now_unix_ms();
        let auth = self.get_skillpass_auth();
        let ext_url = if !req.external_url.trim().is_empty() {
            req.external_url
        } else if auth.connected {
            "https://skillpass.id/hu/account/tickets/add".to_string()
        } else {
            "https://github.com/skillpass-id/skillpass/issues/new".to_string()
        };
        let created_by = auth.account_email;
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        conn.execute(
            "INSERT INTO tickets (id, title, category, priority, status, body, external_url, created_by, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, 'open', ?5, ?6, ?7, ?8, ?9)",
            params![
                &id,
                &title,
                req.category,
                req.priority,
                req.body,
                &ext_url,
                &created_by,
                now as i64,
                now as i64,
            ],
        )?;
        Ok(TicketDto {
            id,
            title,
            category: req.category,
            priority: req.priority,
            status: "open".to_string(),
            body: req.body,
            external_url: ext_url,
            created_by,
            created_at_ms: now,
            updated_at_ms: now,
        })
    }

    pub fn update_ticket(&self, id: &str, req: UpdateTicketReq) -> Result<TicketDto> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let cur = conn
            .query_row(
                "SELECT id, title, category, priority, status, body, external_url, created_by, created_at_ms, updated_at_ms
                 FROM tickets WHERE id=?1",
                params![id],
                |r| {
                    Ok(TicketDto {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        category: r.get(2)?,
                        priority: r.get(3)?,
                        status: r.get(4)?,
                        body: r.get(5)?,
                        external_url: r.get(6)?,
                        created_by: r.get(7)?,
                        created_at_ms: r.get::<_, i64>(8)? as u64,
                        updated_at_ms: r.get::<_, i64>(9)? as u64,
                    })
                },
            )
            .optional()?
            .with_context(|| format!("Ticket {id} not found"))?;
        let now = now_unix_ms();
        let updated = TicketDto {
            id: cur.id,
            title: req
                .title
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(cur.title),
            category: req.category.unwrap_or(cur.category),
            priority: req.priority.unwrap_or(cur.priority),
            status: req.status.unwrap_or(cur.status),
            body: req.body.unwrap_or(cur.body),
            external_url: req.external_url.unwrap_or(cur.external_url),
            created_by: cur.created_by,
            created_at_ms: cur.created_at_ms,
            updated_at_ms: now,
        };
        conn.execute(
            "UPDATE tickets SET title=?1, category=?2, priority=?3, status=?4, body=?5, external_url=?6, updated_at_ms=?7 WHERE id=?8",
            params![
                &updated.title,
                &updated.category,
                &updated.priority,
                &updated.status,
                &updated.body,
                &updated.external_url,
                now as i64,
                id,
            ],
        )?;
        Ok(updated)
    }

    pub fn delete_ticket(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let rows = conn.execute("DELETE FROM tickets WHERE id=?1", params![id])?;
        Ok(rows > 0)
    }

    // =====================================================================
    // Catalog Helper for File Security & Redundancy Inspection
    // =====================================================================

    pub fn catalog_copy_summary(&self, blake3_hex: &str) -> Result<(u32, RedundancyLevel, bool)> {
        if blake3_hex.trim().is_empty() {
            return Ok((0, RedundancyLevel::Unknown, false));
        }
        let conn = self.conn.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut stmt = conn.prepare(
            "SELECT DISTINCT v.id, v.is_cloud
             FROM entries e
             JOIN volumes v ON v.id = e.volume_id
             WHERE e.blake3 = ?1",
        )?;
        let mut vols = 0u32;
        let mut has_cloud = false;
        let rows = stmt.query_map(params![blake3_hex], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0))
        })?;
        for row in rows.flatten() {
            vols += 1;
            if row.1 {
                has_cloud = true;
            }
        }
        let level = if vols >= 3 && has_cloud {
            RedundancyLevel::GreenThreePlus
        } else if vols >= 2 || has_cloud {
            RedundancyLevel::YellowTwoCopies
        } else if vols == 1 {
            RedundancyLevel::RedOneCopy
        } else {
            RedundancyLevel::Unknown
        };
        Ok((vols, level, has_cloud))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn superapp_crud_and_conversions_work() {
        let tmp = std::env::temp_dir().join(format!("skillpass_superapp_{}", Uuid::new_v4().simple()));
        let vm = VaultManager::open(tmp.clone()).unwrap();

        // 1. ProjectPass CRUD (with datasheet, folder_uri & checklist)
        let prj = vm
            .create_project(CreateProjectReq {
                name: "AI Asszisztens Bevezetés".into(),
                description: "Ügyfél projekt".into(),
                status: "active".into(),
                color: "#2563eb".into(),
                tags: vec!["ai".into(), "enterprise".into()],
                owner_email: "istvan@skillpass.id".into(),
                client_name: "Példa Zrt.".into(),
                owner_name: "István".into(),
                start_date: "2026-12-01".into(),
                due_date: "2026-12-31".into(),
                budget: "1.5M Ft".into(),
                priority: "high".into(),
                repository_url: "https://github.com/skillpass-id/skillpass".into(),
                members: vec!["István".into(), "Anna".into()],
            })
            .unwrap();
        assert_eq!(prj.tags.len(), 2);
        assert_eq!(prj.client_name, "Példa Zrt.");
        assert_eq!(prj.members.len(), 2);

        vm.add_project_folder(
            &prj.id,
            AddProjectFolderReq {
                label: "Docs USB".into(),
                uri: "local:///Volumes/Work/Docs".into(),
                kind: "drive".into(),
                drive_id: "drv_1".into(),
                machine_name: "mac-studio".into(),
            },
        )
        .unwrap();
        let tsk = vm
            .create_project_task(
                &prj.id,
                CreateProjectTaskReq {
                    title: "Specifikáció véglegesítése".into(),
                    description: "MD áttekintés".into(),
                    status: "todo".into(),
                    priority: "high".into(),
                    assignee: "Anna".into(),
                    due_date: "2026-12-10".into(),
                    folder_uri: "local:///Volumes/Work/Docs".into(),
                    checklist: vec![TaskChecklistItemDto {
                        id: "c1".into(),
                        text: "Tartalom ellenőrzése".into(),
                        done: true,
                    }],
                    attachments: vec![TaskAttachmentDto {
                        name: "spec.md".into(),
                        uri: "local:///tmp/spec.md".into(),
                        kind: "editpass".into(),
                    }],
                    source_ref: "editpass".into(),
                },
            )
            .unwrap();
        assert_eq!(tsk.folder_uri, "local:///Volumes/Work/Docs");
        assert_eq!(tsk.checklist.len(), 1);
        let upd_tsk = vm
            .update_project_task(
                &prj.id,
                &tsk.id,
                UpdateProjectTaskReq {
                    title: None,
                    description: None,
                    status: Some("done".into()),
                    priority: None,
                    assignee: None,
                    due_date: None,
                    folder_uri: None,
                    checklist: None,
                    attachments: None,
                    source_ref: None,
                },
            )
            .unwrap();
        assert_eq!(upd_tsk.status, "done");
        assert_eq!(vm.list_projects().unwrap().len(), 1);
        // Verify reopening VaultManager runs idempotent ensure_column cleanly
        drop(vm);
        let vm = VaultManager::open(tmp.clone()).unwrap();
        assert_eq!(vm.list_projects().unwrap()[0].client_name, "Példa Zrt.");

        // 2. TalkPass + Convert to Task & Project
        let channels = vm.list_talk_channels().unwrap();
        assert!(!channels.is_empty());
        let chn = &channels[0];
        let msg = vm
            .add_talk_message(
                &chn.id,
                CreateTalkMessageReq {
                    sender: "István".into(),
                    kind: "transcript".into(),
                    body: "Holnap indítjuk a tesztfázist".into(),
                    translated_body: "Tomorrow we start the test phase".into(),
                    lang: "hu".into(),
                    attachment_uri: "local:///tmp/notes.md".into(),
                    attachment_name: "notes.md".into(),
                },
            )
            .unwrap();
        assert_eq!(msg.kind, "transcript");
        let conv_task = vm
            .convert_talk_channel(
                &chn.id,
                ConvertTalkReq {
                    target: "task".into(),
                    title: Some("Tesztfázis indítása".into()),
                    project_id: Some(prj.id.clone()),
                },
            )
            .unwrap();
        assert!(conv_task.task.is_some());

        let conv_prj = vm
            .convert_talk_channel(
                &chn.id,
                ConvertTalkReq {
                    target: "project".into(),
                    title: Some("Meetingből létrejött projekt".into()),
                    project_id: None,
                },
            )
            .unwrap();
        assert!(conv_prj.project.is_some());

        // 3. SharePass download counter & revoke
        let shr = vm
            .create_share_link(CreateShareLinkReq {
                target_uri: "local:///tmp/report.pdf".into(),
                target_name: "report.pdf".into(),
                permission: "download".into(),
                password_hint: String::new(),
                expires_in_hours: 24,
                max_downloads: 1,
            })
            .unwrap();
        assert!(shr.public_url.starts_with("https://shr.skillpass.space/"));
        let hit1 = vm.resolve_and_increment_share_slug(&shr.slug).unwrap();
        assert_eq!(hit1.unwrap().download_count, 1);
        // max_downloads=1 exceeded now:
        assert!(vm.resolve_and_increment_share_slug(&shr.slug).unwrap().is_none());

        // 4. RemotePass hosts + PIN rotate
        let rmt = vm
            .upsert_remote_host(UpsertRemoteHostReq {
                id: None,
                name: "Iroda Windows PC".into(),
                peer_id: "peer_win11".into(),
                host_os: "Windows 11".into(),
                endpoint_url: "192.168.1.44".into(),
                access_pin: String::new(),
                unattended_enabled: true,
                kind: "desktop".into(),
                notes: "Fő munkaállomás".into(),
            })
            .unwrap();
        assert_eq!(rmt.access_pin.len(), 6);
        let rot = vm.rotate_remote_host_pin(&rmt.id).unwrap();
        assert_eq!(rot.access_pin.len(), 6);

        // 5. Contacts & Tickets
        let cnt = vm
            .upsert_contact(UpsertContactReq {
                id: None,
                name: "Nagy Eszter".into(),
                email: "eszter@partner.hu".into(),
                phone: "+36301112233".into(),
                company: "Partner Kft.".into(),
                role_tag: "client".into(),
                skillpass_id: "sp_eszter".into(),
                notes: "Projektvezető".into(),
            })
            .unwrap();
        assert!(vm.list_contacts().unwrap().iter().any(|c| c.id == cnt.id));

        let tkt = vm
            .create_ticket(CreateTicketReq {
                title: "S3 kulcs frissítés".into(),
                category: "cloud".into(),
                priority: "low".into(),
                body: "Részletek".into(),
                external_url: String::new(),
            })
            .unwrap();
        assert_eq!(vm.list_tickets().unwrap().len(), 1);
        vm.update_ticket(
            &tkt.id,
            UpdateTicketReq {
                title: None,
                category: None,
                priority: None,
                status: Some("resolved".into()),
                body: None,
                external_url: None,
            },
        )
        .unwrap();

        let _ = fs::remove_dir_all(&tmp);
    }
}
