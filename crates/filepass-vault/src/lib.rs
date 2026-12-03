use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result, bail};
use argon2::Argon2;
use bip39::Mnemonic;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use filepass_core::{EntryBadges, FileEntry, ListDirResponse, RedundancyLevel, VfsUri};
use rand::RngCore;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use walkdir::WalkDir;
use zeroize::Zeroizing;

pub const VOLUME_MARKER_FILE: &str = ".filepass-volume.json";

fn now_unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn default_scopes() -> String {
    "openid profile email offline_access".to_string()
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OidcEndpointsOverride {
    #[serde(default)]
    pub authorization_endpoint: String,
    #[serde(default)]
    pub token_endpoint: String,
    #[serde(default)]
    pub userinfo_endpoint: String,
    #[serde(default)]
    pub jwks_uri: String,
    #[serde(default)]
    pub revocation_endpoint: String,
    #[serde(default)]
    pub end_session_endpoint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillPassAuthConfig {
    pub issuer_url: String,
    pub client_id: String,
    #[serde(default)]
    pub account_email: String,
    #[serde(default)]
    pub subject_id: String,
    #[serde(default)]
    pub connected: bool,
    #[serde(default = "default_scopes")]
    pub scopes: String,
    #[serde(default)]
    pub org_id: String,
    #[serde(default)]
    pub fixed_redirect_port: Option<u16>,
    #[serde(default)]
    pub custom_endpoints: Option<OidcEndpointsOverride>,
    #[serde(default)]
    pub allow_insecure_http_issuer: bool,
}

impl Default for SkillPassAuthConfig {
    fn default() -> Self {
        Self {
            issuer_url: "https://skillpass.id".to_string(),
            client_id: "skillpass-space".to_string(),
            account_email: String::new(),
            subject_id: String::new(),
            connected: false,
            scopes: default_scopes(),
            org_id: String::new(),
            fixed_redirect_port: None,
            custom_endpoints: None,
            allow_insecure_http_issuer: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VaultMetaFile {
    version: u32,
    pass_salt_hex: String,
    pass_nonce_hex: String,
    pass_wrapped_dek_hex: String,
    rec_salt_hex: String,
    rec_nonce_hex: String,
    rec_wrapped_dek_hex: String,
    created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VolumeMarker {
    volume_id: String,
    label: String,
    created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultStatusDto {
    pub initialized: bool,
    pub unlocked: bool,
    pub vault_dir: String,
    pub secret_count: usize,
    pub skillpass_auth: SkillPassAuthConfig,
    pub total_volumes: usize,
    pub total_files: usize,
    pub red_files: usize,
    pub yellow_files: usize,
    pub green_files: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretMetaDto {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub preview: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogVolumeDto {
    pub id: String,
    pub label: String,
    pub mount_path: String,
    pub fs_type: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub last_seen_ms: u64,
    pub is_cloud: bool,
    pub is_online: bool,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanSummaryDto {
    pub volume_id: String,
    pub label: String,
    pub scanned_files: usize,
    pub hashed_files: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogSearchHit {
    pub volume_id: String,
    pub volume_label: String,
    pub is_online: bool,
    pub name: String,
    pub rel_path: String,
    pub catalog_uri: String,
    pub local_uri: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: u64,
    pub extension: String,
    pub blake3: Option<String>,
    pub redundancy: RedundancyLevel,
    pub copy_count: u32,
    pub has_cloud: bool,
    pub copy_volumes: Vec<String>,
}

#[derive(Clone)]
pub struct VaultManager {
    vault_dir: PathBuf,
    conn: Arc<Mutex<Connection>>,
    unlocked_dek: Arc<Mutex<Option<Zeroizing<[u8; 32]>>>>,
}

impl VaultManager {
    pub fn open(vault_dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&vault_dir)
            .with_context(|| format!("Failed to create vault dir {}", vault_dir.display()))?;
        let db_path = vault_dir.join("catalog.db");
        let conn = Connection::open(&db_path)
            .with_context(|| format!("Failed to open catalog DB {}", db_path.display()))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            CREATE TABLE IF NOT EXISTS volumes (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                mount_path TEXT NOT NULL,
                fs_type TEXT NOT NULL,
                total_bytes INTEGER NOT NULL DEFAULT 0,
                available_bytes INTEGER NOT NULL DEFAULT 0,
                last_seen_ms INTEGER NOT NULL DEFAULT 0,
                is_cloud INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS entries (
                volume_id TEXT NOT NULL,
                rel_path TEXT NOT NULL,
                name TEXT NOT NULL,
                size INTEGER NOT NULL DEFAULT 0,
                modified_ms INTEGER NOT NULL DEFAULT 0,
                blake3 TEXT,
                is_dir INTEGER NOT NULL DEFAULT 0,
                extension TEXT NOT NULL DEFAULT '',
                has_ai_md INTEGER NOT NULL DEFAULT 0,
                has_par2 INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (volume_id, rel_path)
            );
            CREATE INDEX IF NOT EXISTS idx_entries_blake3 ON entries(blake3);
            CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
                name,
                rel_path,
                volume_id UNINDEXED
            );
            CREATE TABLE IF NOT EXISTS vault_secrets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                nonce_hex TEXT NOT NULL,
                ciphertext_hex TEXT NOT NULL,
                preview TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL
            );
            ",
        )?;

        Ok(Self {
            vault_dir,
            conn: Arc::new(Mutex::new(conn)),
            unlocked_dek: Arc::new(Mutex::new(None)),
        })
    }

    fn meta_path(&self) -> PathBuf {
        self.vault_dir.join("vault-meta.json")
    }

    fn skillpass_path(&self) -> PathBuf {
        self.vault_dir.join("skillpass-auth.json")
    }

    pub fn is_initialized(&self) -> bool {
        self.meta_path().exists()
    }

    pub fn is_unlocked(&self) -> bool {
        self.unlocked_dek.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    pub fn get_skillpass_auth(&self) -> SkillPassAuthConfig {
        let p = self.skillpass_path();
        if let Ok(raw) = fs::read_to_string(&p)
            && let Ok(cfg) = serde_json::from_str::<SkillPassAuthConfig>(&raw)
        {
            return cfg;
        }
        SkillPassAuthConfig::default()
    }

    pub fn set_skillpass_auth(&self, cfg: SkillPassAuthConfig) -> Result<SkillPassAuthConfig> {
        fs::create_dir_all(&self.vault_dir)?;
        let path = self.skillpass_path();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&cfg)?)?;
        fs::rename(&tmp, &path)?;
        Ok(cfg)
    }

    pub fn init(&self, password: &str) -> Result<String> {
        if self.is_initialized() {
            bail!("Vault is already initialized");
        }
        if password.trim().len() < 6 {
            bail!("Master password must be at least 6 characters long");
        }

        let mut dek = Zeroizing::new([0u8; 32]);
        rand::rng().fill_bytes(&mut *dek);

        let mut entropy = Zeroizing::new([0u8; 16]);
        rand::rng().fill_bytes(&mut *entropy);
        let mnemonic = Mnemonic::from_entropy(&*entropy)
            .context("Failed to generate BIP39 recovery phrase")?;
        let phrase = Zeroizing::new(mnemonic.to_string());

        let mut pass_salt = [0u8; 16];
        let mut rec_salt = [0u8; 16];
        rand::rng().fill_bytes(&mut pass_salt);
        rand::rng().fill_bytes(&mut rec_salt);

        let kek_pass = derive_kek(password, &pass_salt)?;
        let kek_rec = derive_kek(&phrase, &rec_salt)?;

        let (pass_nonce, pass_wrapped) = wrap_dek(&*dek, &kek_pass)?;
        let (rec_nonce, rec_wrapped) = wrap_dek(&*dek, &kek_rec)?;

        let meta = VaultMetaFile {
            version: 1,
            pass_salt_hex: hex::encode(pass_salt),
            pass_nonce_hex: hex::encode(pass_nonce),
            pass_wrapped_dek_hex: hex::encode(pass_wrapped),
            rec_salt_hex: hex::encode(rec_salt),
            rec_nonce_hex: hex::encode(rec_nonce),
            rec_wrapped_dek_hex: hex::encode(rec_wrapped),
            created_at_ms: now_unix_ms(),
        };

        let meta_path = self.meta_path();
        let tmp = meta_path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string_pretty(&meta)?)?;
        fs::rename(&tmp, &meta_path)?;

        *self.unlocked_dek.lock().unwrap() = Some(dek);
        Ok((*phrase).clone())
    }

    pub fn unlock_with_password(&self, password: &str) -> Result<()> {
        let meta = self.read_meta()?;
        let salt = hex::decode(&meta.pass_salt_hex).context("Corrupt pass salt")?;
        let nonce = hex::decode(&meta.pass_nonce_hex).context("Corrupt pass nonce")?;
        let wrapped = hex::decode(&meta.pass_wrapped_dek_hex).context("Corrupt wrapped DEK")?;
        let kek = derive_kek(password, &salt)?;
        let dek = unwrap_dek(&wrapped, &nonce, &kek).context("Invalid master password")?;
        *self.unlocked_dek.lock().unwrap() = Some(dek);
        Ok(())
    }

    pub fn unlock_with_recovery(&self, phrase: &str) -> Result<()> {
        let parsed = Mnemonic::parse_normalized(phrase.trim())
            .context("Invalid 12-word BIP39 recovery phrase")?;
        let normalized = parsed.to_string();
        let meta = self.read_meta()?;
        let salt = hex::decode(&meta.rec_salt_hex).context("Corrupt recovery salt")?;
        let nonce = hex::decode(&meta.rec_nonce_hex).context("Corrupt recovery nonce")?;
        let wrapped =
            hex::decode(&meta.rec_wrapped_dek_hex).context("Corrupt recovery wrapped DEK")?;
        let kek = derive_kek(&normalized, &salt)?;
        let dek = unwrap_dek(&wrapped, &nonce, &kek)
            .context("Recovery phrase does not match this Vault")?;
        *self.unlocked_dek.lock().unwrap() = Some(dek);
        Ok(())
    }

    pub fn lock(&self) {
        if let Ok(mut guard) = self.unlocked_dek.lock() {
            *guard = None;
        }
    }

    fn read_meta(&self) -> Result<VaultMetaFile> {
        let raw = fs::read_to_string(self.meta_path())
            .context("Vault is not initialized yet")?;
        serde_json::from_str(&raw).context("Invalid vault-meta.json")
    }

    fn current_dek(&self) -> Result<Zeroizing<[u8; 32]>> {
        let guard = self.unlocked_dek.lock().unwrap();
        let Some(ref dek) = *guard else {
            bail!("Vault is locked — unlock with master password or recovery phrase");
        };
        Ok(Zeroizing::new(**dek))
    }

    pub fn put_secret(&self, name: &str, kind: &str, plaintext: &str) -> Result<SecretMetaDto> {
        let clean_name = name.trim();
        if clean_name.is_empty() {
            bail!("Secret name cannot be empty");
        }
        let dek = self.current_dek()?;
        let mut nonce = [0u8; 12];
        rand::rng().fill_bytes(&mut nonce);
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&*dek));
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce), plaintext.as_bytes())
            .map_err(|e| anyhow::anyhow!("Encryption failed: {e}"))?;

        let id = Uuid::new_v4().to_string();
        let preview = mask_secret_preview(plaintext);
        let created_at_ms = now_unix_ms();

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO vault_secrets (id, name, kind, nonce_hex, ciphertext_hex, preview, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id,
                clean_name,
                kind.trim(),
                hex::encode(nonce),
                hex::encode(ciphertext),
                preview,
                created_at_ms as i64
            ],
        )?;

        Ok(SecretMetaDto {
            id,
            name: clean_name.to_string(),
            kind: kind.trim().to_string(),
            preview,
            created_at_ms,
        })
    }

    pub fn list_secrets(&self) -> Result<Vec<SecretMetaDto>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, kind, preview, created_at_ms FROM vault_secrets ORDER BY created_at_ms DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SecretMetaDto {
                id: r.get(0)?,
                name: r.get(1)?,
                kind: r.get(2)?,
                preview: r.get(3)?,
                created_at_ms: r.get::<_, i64>(4)? as u64,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn get_secret_plaintext(&self, id: &str) -> Result<String> {
        let dek = self.current_dek()?;
        let conn = self.conn.lock().unwrap();
        let row: Option<(String, String)> = conn
            .query_row(
                "SELECT nonce_hex, ciphertext_hex FROM vault_secrets WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((nonce_hex, ct_hex)) = row else {
            bail!("Secret not found");
        };
        let nonce_bytes = hex::decode(&nonce_hex)?;
        let ct_bytes = hex::decode(&ct_hex)?;
        let cipher = ChaCha20Poly1305::new(Key::from_slice(&*dek));
        let plain = cipher
            .decrypt(Nonce::from_slice(&nonce_bytes), ct_bytes.as_slice())
            .map_err(|_| anyhow::anyhow!("Decryption failed — invalid Vault key"))?;
        String::from_utf8(plain).context("Secret is not valid UTF-8")
    }

    pub fn delete_secret(&self, id: &str) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute("DELETE FROM vault_secrets WHERE id = ?1", params![id])?;
        Ok(affected > 0)
    }

    pub fn status(&self) -> Result<VaultStatusDto> {
        let conn = self.conn.lock().unwrap();
        let secret_count: usize = conn
            .query_row("SELECT COUNT(*) FROM vault_secrets", [], |r| r.get::<_, i64>(0))
            .unwrap_or(0) as usize;
        let total_volumes: usize = conn
            .query_row("SELECT COUNT(*) FROM volumes", [], |r| r.get::<_, i64>(0))
            .unwrap_or(0) as usize;
        let total_files: usize = conn
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE is_dir = 0",
                [],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0) as usize;

        let mut red_files = 0usize;
        let mut yellow_files = 0usize;
        let mut green_files = 0usize;

        let mut stmt = conn.prepare(
            "SELECT COUNT(DISTINCT volume_id), COUNT(*) FROM entries WHERE is_dir = 0 AND blake3 IS NOT NULL GROUP BY blake3",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows.flatten() {
            let (distinct_vols, file_rows) = row;
            let n = file_rows.max(0) as usize;
            if distinct_vols >= 3 {
                green_files += n;
            } else if distinct_vols == 2 {
                yellow_files += n;
            } else {
                red_files += n;
            }
        }

        Ok(VaultStatusDto {
            initialized: self.is_initialized(),
            unlocked: self.is_unlocked(),
            vault_dir: self.vault_dir.display().to_string(),
            secret_count,
            skillpass_auth: self.get_skillpass_auth(),
            total_volumes,
            total_files,
            red_files,
            yellow_files,
            green_files,
        })
    }

    pub fn scan_local_path(
        &self,
        root: &Path,
        label_override: Option<String>,
        is_cloud: bool,
    ) -> Result<ScanSummaryDto> {
        if !root.exists() || !root.is_dir() {
            bail!("Scan root does not exist or is not a directory: {}", root.display());
        }
        let canon = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        let (volume_id, marker_label) = resolve_or_create_volume_id(&canon, label_override.as_deref());
        let label = label_override
            .filter(|s| !s.trim().is_empty())
            .or(marker_label)
            .unwrap_or_else(|| {
                canon
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Local Volume")
                    .to_string()
            });
        let mount_str = canon.to_string_lossy().to_string();
        let now = now_unix_ms();

        // Snapshot previously hashed (size, modified_ms, blake3) to avoid re-hashing unchanged files
        let prev_map: HashMap<String, (u64, u64, String)> = {
            let conn = self.conn.lock().unwrap();
            let mut stmt = conn.prepare(
                "SELECT rel_path, size, modified_ms, blake3 FROM entries WHERE volume_id = ?1 AND blake3 IS NOT NULL",
            )?;
            let mut map = HashMap::new();
            let rows = stmt.query_map(params![volume_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)? as u64,
                    r.get::<_, i64>(2)? as u64,
                    r.get::<_, String>(3)?,
                ))
            })?;
            for row in rows.flatten() {
                map.insert(row.0, (row.1, row.2, row.3));
            }
            map
        };

        struct ScannedRow {
            rel_path: String,
            name: String,
            size: u64,
            modified_ms: u64,
            blake3: Option<String>,
            is_dir: bool,
            extension: String,
        }

        let mut collected = Vec::new();
        let mut hashed_files = 0usize;
        let mut total_bytes = 0u64;

        for entry in WalkDir::new(&canon)
            .into_iter()
            .filter_entry(|e| {
                let n = e.file_name().to_string_lossy();
                n != ".git"
                    && n != "node_modules"
                    && n != "target"
                    && n != VOLUME_MARKER_FILE
                    && n != ".DS_Store"
            })
            .filter_map(Result::ok)
        {
            let Ok(rel) = entry.path().strip_prefix(&canon) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str.is_empty() {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let is_dir = meta.is_dir();
            let name = entry.file_name().to_string_lossy().to_string();
            let size = if is_dir { 0 } else { meta.len() };
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let extension = if is_dir {
                String::new()
            } else {
                Path::new(&name)
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
            };

            let blake3 = if is_dir {
                None
            } else {
                total_bytes += size;
                if let Some((ps, pm, ph)) = prev_map.get(&rel_str)
                    && *ps == size
                    && *pm == modified_ms
                {
                    Some(ph.clone())
                } else {
                    match hash_file_blake3(entry.path()) {
                        Ok(h) => {
                            hashed_files += 1;
                            Some(h)
                        }
                        Err(_) => None,
                    }
                }
            };

            collected.push(ScannedRow {
                rel_path: rel_str,
                name,
                size,
                modified_ms,
                blake3,
                is_dir,
                extension,
            });
        }

        let scanned_files = collected.iter().filter(|r| !r.is_dir).count();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        tx.execute(
            "INSERT INTO volumes (id, label, mount_path, fs_type, total_bytes, available_bytes, last_seen_ms, is_cloud)
             VALUES (?1, ?2, ?3, 'local', 0, 0, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               label = excluded.label,
               mount_path = excluded.mount_path,
               last_seen_ms = excluded.last_seen_ms,
               is_cloud = excluded.is_cloud",
            params![volume_id, label, mount_str, now as i64, if is_cloud { 1 } else { 0 }],
        )?;

        tx.execute("DELETE FROM entries WHERE volume_id = ?1", params![volume_id])?;
        tx.execute("DELETE FROM entries_fts WHERE volume_id = ?1", params![volume_id])?;

        {
            let mut ins_e = tx.prepare(
                "INSERT INTO entries (volume_id, rel_path, name, size, modified_ms, blake3, is_dir, extension, has_ai_md, has_par2)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0)",
            )?;
            let mut ins_fts = tx.prepare(
                "INSERT INTO entries_fts (name, rel_path, volume_id) VALUES (?1, ?2, ?3)",
            )?;
            for row in &collected {
                ins_e.execute(params![
                    volume_id,
                    row.rel_path,
                    row.name,
                    row.size as i64,
                    row.modified_ms as i64,
                    row.blake3,
                    if row.is_dir { 1 } else { 0 },
                    row.extension
                ])?;
                ins_fts.execute(params![row.name, row.rel_path, volume_id])?;
            }
        }

        tx.commit()?;

        Ok(ScanSummaryDto {
            volume_id,
            label,
            scanned_files,
            hashed_files,
            total_bytes,
        })
    }

    pub fn list_volumes(&self) -> Result<Vec<CatalogVolumeDto>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT v.id, v.label, v.mount_path, v.fs_type, v.total_bytes, v.available_bytes, v.last_seen_ms, v.is_cloud,
                    (SELECT COUNT(*) FROM entries e WHERE e.volume_id = v.id AND e.is_dir = 0) AS file_count
             FROM volumes v ORDER BY v.last_seen_ms DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            let mount_path: String = r.get(2)?;
            let is_online = Path::new(&mount_path).exists();
            Ok(CatalogVolumeDto {
                id: r.get(0)?,
                label: r.get(1)?,
                mount_path,
                fs_type: r.get(3)?,
                total_bytes: r.get::<_, i64>(4)? as u64,
                available_bytes: r.get::<_, i64>(5)? as u64,
                last_seen_ms: r.get::<_, i64>(6)? as u64,
                is_cloud: r.get::<_, i64>(7)? != 0,
                is_online,
                file_count: r.get::<_, i64>(8)? as usize,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn enrich_local_entries(&self, dir_path: &Path, entries: &mut [FileEntry]) {
        if entries.is_empty() {
            return;
        }
        let canon_dir = fs::canonicalize(dir_path).unwrap_or_else(|_| dir_path.to_path_buf());
        let dir_str = canon_dir.to_string_lossy().replace('\\', "/");

        let Ok(conn) = self.conn.lock() else {
            return;
        };

        // Find matching indexed volume with the longest mount_path prefix containing dir_path
        let mut stmt = match conn.prepare("SELECT id, mount_path FROM volumes") {
            Ok(s) => s,
            Err(_) => return,
        };
        let mut best: Option<(String, String)> = None;
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for row in rows.flatten() {
                let mount_norm = row.1.replace('\\', "/");
                let matches = dir_str == mount_norm
                    || dir_str.starts_with(&format!("{}/", mount_norm.trim_end_matches('/')));
                if matches {
                    let take = best
                        .as_ref()
                        .is_none_or(|(_, b)| mount_norm.len() > b.len());
                    if take {
                        best = Some((row.0, mount_norm));
                    }
                }
            }
        }
        let Some((volume_id, mount_norm)) = best else {
            return;
        };
        let base_prefix = if dir_str == mount_norm {
            String::new()
        } else {
            dir_str
                .trim_start_matches(mount_norm.trim_end_matches('/'))
                .trim_start_matches('/')
                .to_string()
        };

        // Preload redundancy summary map for all hashes present on this volume
        let mut hash_stats: HashMap<String, (u32, bool)> = HashMap::new();
        if let Ok(mut hstmt) = conn.prepare(
            "SELECT e2.blake3, COUNT(DISTINCT e2.volume_id), MAX(v2.is_cloud)
             FROM entries e2
             JOIN volumes v2 ON v2.id = e2.volume_id
             WHERE e2.blake3 IN (SELECT DISTINCT blake3 FROM entries WHERE volume_id = ?1 AND blake3 IS NOT NULL)
             GROUP BY e2.blake3",
        ) && let Ok(hrows) = hstmt.query_map(params![volume_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)? as u32,
                r.get::<_, i64>(2)? != 0,
            ))
        }) {
            for hr in hrows.flatten() {
                hash_stats.insert(hr.0, (hr.1, hr.2));
            }
        }

        let Ok(mut estmt) =
            conn.prepare("SELECT blake3, has_ai_md, has_par2 FROM entries WHERE volume_id = ?1 AND rel_path = ?2")
        else {
            return;
        };

        for entry in entries.iter_mut() {
            if entry.is_dir {
                continue;
            }
            let rel = if base_prefix.is_empty() {
                entry.name.clone()
            } else {
                format!("{base_prefix}/{}", entry.name)
            };
            if let Ok(Some((hash_opt, has_ai, has_par2))) = estmt
                .query_row(params![volume_id, rel], |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, i64>(1)? != 0,
                        r.get::<_, i64>(2)? != 0,
                    ))
                })
                .optional()
                && let Some(hash) = hash_opt
            {
                let (copy_count, has_cloud) = hash_stats.get(&hash).copied().unwrap_or((1, false));
                entry.blake3 = Some(hash);
                entry.badges = EntryBadges {
                    redundancy: redundancy_from_count(copy_count),
                    copy_count,
                    has_cloud,
                    has_ai_md: has_ai,
                    has_par2,
                    is_offline: false,
                    share_mode: None,
                };
            }
        }
    }

    pub fn list_catalog_dir(&self, volume_id: &str, subpath: &str) -> Result<ListDirResponse> {
        let conn = self.conn.lock().unwrap();
        let mount_path: String = conn
            .query_row(
                "SELECT mount_path FROM volumes WHERE id = ?1",
                params![volume_id],
                |r| r.get(0),
            )
            .with_context(|| format!("Catalog volume '{volume_id}' not found"))?;

        let norm_sub = subpath.trim_matches('/').replace('\\', "/");
        let prefix = if norm_sub.is_empty() {
            String::new()
        } else {
            format!("{norm_sub}/")
        };

        let mut hash_stats: HashMap<String, (u32, bool)> = HashMap::new();
        {
            let mut hstmt = conn.prepare(
                "SELECT e2.blake3, COUNT(DISTINCT e2.volume_id), MAX(v2.is_cloud)
                 FROM entries e2
                 JOIN volumes v2 ON v2.id = e2.volume_id
                 WHERE e2.blake3 IS NOT NULL
                 GROUP BY e2.blake3",
            )?;
            let rows = hstmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)? as u32,
                    r.get::<_, i64>(2)? != 0,
                ))
            })?;
            for row in rows.flatten() {
                hash_stats.insert(row.0, (row.1, row.2));
            }
        }

        let mut stmt = conn.prepare(
            "SELECT rel_path, size, modified_ms, blake3, is_dir, extension, has_ai_md, has_par2
             FROM entries WHERE volume_id = ?1",
        )?;
        let rows = stmt.query_map(params![volume_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, i64>(2)? as u64,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)? != 0,
                r.get::<_, String>(5)?,
                r.get::<_, i64>(6)? != 0,
                r.get::<_, i64>(7)? != 0,
            ))
        })?;

        let mut children: BTreeMap<String, FileEntry> = BTreeMap::new();
        let is_online = Path::new(&mount_path).exists();

        for row in rows.flatten() {
            let (rel_path, size, modified_ms, blake3, is_dir, extension, has_ai_md, has_par2) = row;
            let rest = if prefix.is_empty() {
                rel_path.as_str()
            } else if let Some(r) = rel_path.strip_prefix(&prefix) {
                r
            } else {
                continue;
            };
            if rest.is_empty() {
                continue;
            }
            if let Some((dir_name, _)) = rest.split_once('/') {
                let full_rel = if norm_sub.is_empty() {
                    dir_name.to_string()
                } else {
                    format!("{norm_sub}/{dir_name}")
                };
                children.entry(dir_name.to_string()).or_insert_with(|| FileEntry {
                    name: dir_name.to_string(),
                    uri: format!("catalog://{volume_id}/{full_rel}"),
                    path: full_rel,
                    is_dir: true,
                    is_archive: false,
                    size: 0,
                    modified_ms,
                    extension: String::new(),
                    readonly: true,
                    blake3: None,
                    badges: EntryBadges {
                        is_offline: !is_online,
                        ..EntryBadges::default()
                    },
                });
            } else {
                let (copy_count, has_cloud) = blake3
                    .as_deref()
                    .and_then(|h| hash_stats.get(h).copied())
                    .unwrap_or((if is_dir { 0 } else { 1 }, false));
                children.insert(
                    rest.to_string(),
                    FileEntry {
                        name: rest.to_string(),
                        uri: format!("catalog://{volume_id}/{rel_path}"),
                        path: rel_path,
                        is_dir,
                        is_archive: false,
                        size,
                        modified_ms,
                        extension,
                        readonly: true,
                        blake3,
                        badges: EntryBadges {
                            redundancy: if is_dir {
                                RedundancyLevel::Unknown
                            } else {
                                redundancy_from_count(copy_count)
                            },
                            copy_count,
                            has_cloud,
                            has_ai_md,
                            has_par2,
                            is_offline: !is_online,
                            share_mode: None,
                        },
                    },
                );
            }
        }

        let mut entries: Vec<FileEntry> = children.into_values().collect();
        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
        });

        let parent_uri = if norm_sub.is_empty() {
            None
        } else {
            let p = norm_sub.rsplit_once('/').map(|(a, _)| a).unwrap_or("");
            Some(if p.is_empty() {
                format!("catalog://{volume_id}/")
            } else {
                format!("catalog://{volume_id}/{p}")
            })
        };

        Ok(ListDirResponse {
            uri: if norm_sub.is_empty() {
                format!("catalog://{volume_id}/")
            } else {
                format!("catalog://{volume_id}/{norm_sub}")
            },
            parent_uri,
            entries,
        })
    }

    pub fn global_search(&self, query: &str, limit: usize) -> Result<Vec<CatalogSearchHit>> {
        let clean = query.trim();
        if clean.is_empty() {
            return Ok(Vec::new());
        }
        let like_pat = format!("%{}%", clean.to_ascii_lowercase());
        let conn = self.conn.lock().unwrap();

        let mut stmt = conn.prepare(
            "SELECT e.volume_id, v.label, v.mount_path, e.name, e.rel_path, e.is_dir, e.size, e.modified_ms, e.extension, e.blake3
             FROM entries e
             JOIN volumes v ON v.id = e.volume_id
             WHERE lower(e.name) LIKE ?1 OR lower(e.rel_path) LIKE ?1
             ORDER BY e.is_dir DESC, e.size DESC
             LIMIT ?2",
        )?;

        let mut vols_by_hash: HashMap<String, (Vec<String>, bool)> = HashMap::new();
        {
            let mut hstmt = conn.prepare(
                "SELECT e.blake3, v.label, v.is_cloud
                 FROM entries e
                 JOIN volumes v ON v.id = e.volume_id
                 WHERE e.blake3 IS NOT NULL",
            )?;
            let hrows = hstmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)? != 0,
                ))
            })?;
            for hr in hrows.flatten() {
                let entry = vols_by_hash.entry(hr.0).or_insert_with(|| (Vec::new(), false));
                if !entry.0.contains(&hr.1) {
                    entry.0.push(hr.1);
                }
                if hr.2 {
                    entry.1 = true;
                }
            }
        }

        let rows = stmt.query_map(params![like_pat, limit as i64], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)? != 0,
                r.get::<_, i64>(6)? as u64,
                r.get::<_, i64>(7)? as u64,
                r.get::<_, String>(8)?,
                r.get::<_, Option<String>>(9)?,
            ))
        })?;

        let mut hits = Vec::new();
        for row in rows.flatten() {
            let (vol_id, vol_label, mount_path, name, rel_path, is_dir, size, modified_ms, extension, blake3) = row;
            let full_local = Path::new(&mount_path).join(&rel_path);
            let is_online = Path::new(&mount_path).exists();
            let (copy_volumes, has_cloud) = blake3
                .as_deref()
                .and_then(|h| vols_by_hash.get(h).cloned())
                .unwrap_or_else(|| (vec![vol_label.clone()], false));
            let copy_count = copy_volumes.len() as u32;
            hits.push(CatalogSearchHit {
                catalog_uri: format!("catalog://{vol_id}/{rel_path}"),
                local_uri: VfsUri::local(&full_local).raw,
                volume_id: vol_id,
                volume_label: vol_label,
                is_online,
                name,
                rel_path,
                is_dir,
                size,
                modified_ms,
                extension,
                blake3,
                redundancy: if is_dir {
                    RedundancyLevel::Unknown
                } else {
                    redundancy_from_count(copy_count)
                },
                copy_count,
                has_cloud,
                copy_volumes,
            });
        }
        Ok(hits)
    }
}

fn redundancy_from_count(copy_count: u32) -> RedundancyLevel {
    if copy_count >= 3 {
        RedundancyLevel::GreenThreePlus
    } else if copy_count == 2 {
        RedundancyLevel::YellowTwoCopies
    } else if copy_count == 1 {
        RedundancyLevel::RedOneCopy
    } else {
        RedundancyLevel::Unknown
    }
}

fn derive_kek(secret: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    let mut out = Zeroizing::new([0u8; 32]);
    Argon2::default()
        .hash_password_into(secret.as_bytes(), salt, &mut *out)
        .map_err(|e| anyhow::anyhow!("Argon2id key derivation failed: {e}"))?;
    Ok(out)
}

fn wrap_dek(dek: &[u8; 32], kek: &[u8; 32]) -> Result<([u8; 12], Vec<u8>)> {
    let mut nonce = [0u8; 12];
    rand::rng().fill_bytes(&mut nonce);
    let cipher = ChaCha20Poly1305::new(Key::from_slice(kek));
    let wrapped = cipher
        .encrypt(Nonce::from_slice(&nonce), dek.as_slice())
        .map_err(|e| anyhow::anyhow!("DEK wrap failed: {e}"))?;
    Ok((nonce, wrapped))
}

fn unwrap_dek(wrapped: &[u8], nonce: &[u8], kek: &[u8; 32]) -> Result<Zeroizing<[u8; 32]>> {
    let cipher = ChaCha20Poly1305::new(Key::from_slice(kek));
    let plain = Zeroizing::new(
        cipher
            .decrypt(Nonce::from_slice(nonce), wrapped)
            .map_err(|_| anyhow::anyhow!("Failed to unwrap DEK"))?,
    );
    if plain.len() != 32 {
        bail!("Corrupt unwrapped DEK length");
    }
    let mut out = Zeroizing::new([0u8; 32]);
    out.copy_from_slice(&plain);
    Ok(out)
}

fn mask_secret_preview(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() <= 6 {
        "••••".to_string()
    } else {
        format!("{}•••• ({} chars)", &trimmed[..3], trimmed.len())
    }
}

fn hash_file_blake3(path: &Path) -> Result<String> {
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

fn resolve_or_create_volume_id(root: &Path, label_override: Option<&str>) -> (String, Option<String>) {
    let marker_path = root.join(VOLUME_MARKER_FILE);
    if let Ok(raw) = fs::read_to_string(&marker_path)
        && let Ok(marker) = serde_json::from_str::<VolumeMarker>(&raw)
        && !marker.volume_id.trim().is_empty()
    {
        return (marker.volume_id, Some(marker.label));
    }

    let vol_id = format!("FP-VOL-{}", &Uuid::new_v4().simple().to_string()[..12].to_uppercase());
    let label = label_override
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            root.file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Local Volume")
                .to_string()
        });
    let marker = VolumeMarker {
        volume_id: vol_id.clone(),
        label: label.clone(),
        created_at_ms: now_unix_ms(),
    };
    if let Ok(json) = serde_json::to_string_pretty(&marker)
        && fs::write(&marker_path, json).is_ok()
    {
        return (vol_id, Some(label));
    }

    // Read-only fallback: deterministic ID from canonical path
    let hash = blake3::hash(root.to_string_lossy().as_bytes()).to_hex();
    (format!("FP-VOL-{}", &hash[..12].to_ascii_uppercase()), Some(label))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_encryption_password_recovery_and_secrets_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("filepass2_vault_env_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let vm = VaultManager::open(tmp.clone()).unwrap();
        assert!(!vm.is_initialized());
        assert!(!vm.is_unlocked());

        let phrase = vm.init("super-secret-pass").unwrap();
        assert_eq!(phrase.split_whitespace().count(), 12);
        assert!(vm.is_initialized());
        assert!(vm.is_unlocked());

        let meta = vm.put_secret("OpenAI Key", "ai_api", "sk-test-123456789").unwrap();
        assert!(!meta.preview.contains("123456789"));
        assert_eq!(vm.list_secrets().unwrap().len(), 1);
        assert_eq!(vm.get_secret_plaintext(&meta.id).unwrap(), "sk-test-123456789");

        vm.lock();
        assert!(!vm.is_unlocked());
        assert!(vm.get_secret_plaintext(&meta.id).is_err());
        assert!(vm.unlock_with_password("wrong-pass").is_err());

        vm.unlock_with_recovery(&phrase).unwrap();
        assert!(vm.is_unlocked());
        assert_eq!(vm.get_secret_plaintext(&meta.id).unwrap(), "sk-test-123456789");

        vm.lock();
        vm.unlock_with_password("super-secret-pass").unwrap();
        assert_eq!(vm.get_secret_plaintext(&meta.id).unwrap(), "sk-test-123456789");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn catalog_scan_redundancy_321_offline_browse_and_fts_search() {
        let tmp = std::env::temp_dir().join(format!("filepass2_vault_321_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let vault_dir = tmp.join("vault");
        let vol1 = tmp.join("vol_laptop");
        let vol2 = tmp.join("vol_usb");
        let vol3 = tmp.join("vol_cloud");
        fs::create_dir_all(vol1.join("docs")).unwrap();
        fs::create_dir_all(vol2.join("backup")).unwrap();
        fs::create_dir_all(vol3.join("mirror")).unwrap();

        let payload = b"Important SkillPass asset payload!";
        fs::write(vol1.join("docs/contract.txt"), payload).unwrap();

        let vm = VaultManager::open(vault_dir).unwrap();
        let s1 = vm.scan_local_path(&vol1, Some("Laptop".into()), false).unwrap();
        assert_eq!(s1.scanned_files, 1);

        let mut list1 = vec![FileEntry {
            name: "contract.txt".into(),
            uri: VfsUri::local(&vol1.join("docs/contract.txt")).raw,
            path: vol1.join("docs/contract.txt").to_string_lossy().to_string(),
            is_dir: false,
            is_archive: false,
            size: payload.len() as u64,
            modified_ms: 0,
            extension: "txt".into(),
            readonly: false,
            blake3: None,
            badges: EntryBadges::default(),
        }];
        vm.enrich_local_entries(&vol1.join("docs"), &mut list1);
        assert_eq!(list1[0].badges.redundancy, RedundancyLevel::RedOneCopy);
        assert_eq!(list1[0].badges.copy_count, 1);

        // Second physical copy -> Yellow
        fs::write(vol2.join("backup/contract.txt"), payload).unwrap();
        vm.scan_local_path(&vol2, Some("Red USB".into()), false).unwrap();
        vm.enrich_local_entries(&vol1.join("docs"), &mut list1);
        assert_eq!(list1[0].badges.redundancy, RedundancyLevel::YellowTwoCopies);
        assert_eq!(list1[0].badges.copy_count, 2);

        // Third cloud copy -> Green + has_cloud
        fs::write(vol3.join("mirror/contract.txt"), payload).unwrap();
        vm.scan_local_path(&vol3, Some("SkillPass Cloud".into()), true).unwrap();
        vm.enrich_local_entries(&vol1.join("docs"), &mut list1);
        assert_eq!(list1[0].badges.redundancy, RedundancyLevel::GreenThreePlus);
        assert_eq!(list1[0].badges.copy_count, 3);
        assert!(list1[0].badges.has_cloud);

        // Offline catalog:// browse & search
        let cat_docs = vm.list_catalog_dir(&s1.volume_id, "docs").unwrap();
        assert_eq!(cat_docs.entries.len(), 1);
        assert_eq!(cat_docs.entries[0].badges.redundancy, RedundancyLevel::GreenThreePlus);

        let hits = vm.global_search("contract", 20).unwrap();
        assert_eq!(hits.len(), 3);
        assert_eq!(hits[0].redundancy, RedundancyLevel::GreenThreePlus);

        let _ = fs::remove_dir_all(&tmp);
    }
}
