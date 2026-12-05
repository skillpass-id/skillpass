use std::collections::HashMap;
use std::sync::Mutex;

use anyhow::Result;
use zeroize::Zeroizing;

pub const KEYRING_SERVICE: &str = "id.skillpass.space";

/// Abstraction over secret refresh-token storage so production uses the OS keychain
/// while tests use an in-memory store without OS keychain prompts.
pub trait TokenStore: Send + Sync {
    fn backend_name(&self) -> &'static str;
    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>>;
    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()>;
    fn delete_refresh_token(&self, account: &str) -> Result<()>;
}

/// Deterministic in-memory refresh-token store for unit/integration tests and fallback targets.
#[derive(Default)]
pub struct MemoryTokenStore {
    entries: Mutex<HashMap<String, Zeroizing<String>>>,
}

impl MemoryTokenStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl TokenStore for MemoryTokenStore {
    fn backend_name(&self) -> &'static str {
        "In-Memory Test Store"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        let guard = self
            .entries
            .lock()
            .map_err(|_| anyhow::anyhow!("MemoryTokenStore lock poisoned"))?;
        Ok(guard.get(account).cloned())
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| anyhow::anyhow!("MemoryTokenStore lock poisoned"))?;
        guard.insert(account.to_string(), Zeroizing::new(token.to_string()));
        Ok(())
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| anyhow::anyhow!("MemoryTokenStore lock poisoned"))?;
        guard.remove(account);
        Ok(())
    }
}

/// Native macOS Keychain storage via Security.framework.
#[cfg(target_os = "macos")]
pub struct OsKeyringStore;

#[cfg(target_os = "macos")]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        "Apple Keychain"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        use security_framework::passwords::get_generic_password;
        const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
        match get_generic_password(KEYRING_SERVICE, account) {
            Ok(bytes) => {
                let text = String::from_utf8(bytes)
                    .map_err(|_| anyhow::anyhow!("Keychain entry is not valid UTF-8"))?;
                Ok(Some(Zeroizing::new(text)))
            }
            Err(err) if err.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(None),
            Err(err) => Err(err.into()),
        }
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        use security_framework::passwords::set_generic_password;
        set_generic_password(KEYRING_SERVICE, account, token.as_bytes())?;
        Ok(())
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        use security_framework::passwords::delete_generic_password;
        const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
        match delete_generic_password(KEYRING_SERVICE, account) {
            Ok(()) => Ok(()),
            Err(err) if err.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(()),
            Err(err) => Err(err.into()),
        }
    }
}

/// Native Linux Secret Service storage via `secret-tool` (secret passed strictly over stdin).
#[cfg(target_os = "linux")]
pub struct OsKeyringStore;

#[cfg(target_os = "linux")]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        "Linux Secret Service"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        use std::process::Command;
        let out = Command::new("secret-tool")
            .args([
                "lookup",
                "service",
                KEYRING_SERVICE,
                "account",
                account,
            ])
            .output()?;
        if !out.status.success() {
            if out.stdout.is_empty() {
                return Ok(None);
            }
            anyhow::bail!(
                "secret-tool lookup failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        let s = String::from_utf8(out.stdout)?;
        let trimmed = s.trim_end_matches(&['\r', '\n'][..]).to_string();
        if trimmed.is_empty() {
            Ok(None)
        } else {
            Ok(Some(Zeroizing::new(trimmed)))
        }
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let mut child = Command::new("secret-tool")
            .args([
                "store",
                "--label=SkillPass.ID Refresh Token",
                "service",
                KEYRING_SERVICE,
                "account",
                account,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(token.as_bytes())?;
        }
        let out = child.wait_with_output()?;
        if !out.status.success() {
            anyhow::bail!(
                "secret-tool store failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        Ok(())
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        use std::process::Command;
        let _ = Command::new("secret-tool")
            .args([
                "clear",
                "service",
                KEYRING_SERVICE,
                "account",
                account,
            ])
            .output()?;
        Ok(())
    }
}

/// Native Windows Credential Manager via Win32 advapi32 FFI (zero console/PowerShell spawns).
#[cfg(target_os = "windows")]
pub struct OsKeyringStore;

#[cfg(target_os = "windows")]
mod win_cred {
    use std::ffi::c_void;
    use std::ptr;

    pub const CRED_TYPE_GENERIC: u32 = 1;
    pub const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    pub const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    pub struct FileTime {
        pub dw_low_date_time: u32,
        pub dw_high_date_time: u32,
    }

    #[repr(C)]
    pub struct CredentialW {
        pub flags: u32,
        pub r#type: u32,
        pub target_name: *mut u16,
        pub comment: *mut u16,
        pub last_written: FileTime,
        pub credential_blob_size: u32,
        pub credential_blob: *mut u8,
        pub persist: u32,
        pub attribute_count: u32,
        pub attributes: *mut c_void,
        pub target_alias: *mut u16,
        pub user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        pub fn CredReadW(
            target_name: *const u16,
            cred_type: u32,
            flags: u32,
            credential: *mut *mut CredentialW,
        ) -> i32;
        pub fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
        pub fn CredDeleteW(target_name: *const u16, cred_type: u32, flags: u32) -> i32;
        pub fn CredFree(buffer: *const c_void);
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn GetLastError() -> u32;
    }

    pub fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn target_name(service: &str, account: &str) -> Vec<u16> {
        to_wide(&format!("{service}:{account}"))
    }

    pub fn read_secret(service: &str, account: &str) -> anyhow::Result<Option<String>> {
        let target = target_name(service, account);
        let mut cred_ptr: *mut CredentialW = ptr::null_mut();
        // SAFETY: Valid Win32 CredReadW invocation with NUL-terminated UTF-16 target name.
        unsafe {
            let ok = CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred_ptr);
            if ok == 0 {
                let err = GetLastError();
                if err == ERROR_NOT_FOUND {
                    return Ok(None);
                }
                anyhow::bail!("Windows Credential Manager read failed (Win32 error {err})");
            }
            if cred_ptr.is_null() {
                return Ok(None);
            }
            let bytes = if (*cred_ptr).credential_blob.is_null()
                || (*cred_ptr).credential_blob_size == 0
            {
                Vec::new()
            } else {
                std::slice::from_raw_parts(
                    (*cred_ptr).credential_blob,
                    (*cred_ptr).credential_blob_size as usize,
                )
                .to_vec()
            };
            CredFree(cred_ptr.cast());
            let secret = String::from_utf8(bytes)?;
            if secret.is_empty() {
                Ok(None)
            } else {
                Ok(Some(secret))
            }
        }
    }

    pub fn write_secret(service: &str, account: &str, token: &str) -> anyhow::Result<()> {
        let mut target = target_name(service, account);
        let mut user = to_wide(account);
        let mut blob = token.as_bytes().to_vec();
        let cred = CredentialW {
            flags: 0,
            r#type: CRED_TYPE_GENERIC,
            target_name: target.as_mut_ptr(),
            comment: ptr::null_mut(),
            last_written: FileTime {
                dw_low_date_time: 0,
                dw_high_date_time: 0,
            },
            credential_blob_size: blob.len() as u32,
            credential_blob: if blob.is_empty() {
                ptr::null_mut()
            } else {
                blob.as_mut_ptr()
            },
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: ptr::null_mut(),
            target_alias: ptr::null_mut(),
            user_name: user.as_mut_ptr(),
        };
        // SAFETY: All pointers in `cred` remain valid for the duration of `CredWriteW`.
        unsafe {
            if CredWriteW(&cred, 0) == 0 {
                let err = GetLastError();
                anyhow::bail!("Windows Credential Manager write failed (Win32 error {err})");
            }
        }
        Ok(())
    }

    pub fn delete_secret(service: &str, account: &str) -> anyhow::Result<()> {
        let target = target_name(service, account);
        // SAFETY: Valid Win32 CredDeleteW invocation with NUL-terminated UTF-16 target name.
        unsafe {
            if CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0 {
                let err = GetLastError();
                if err != ERROR_NOT_FOUND {
                    anyhow::bail!("Windows Credential Manager delete failed (Win32 error {err})");
                }
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
static WIN_TOKEN_CACHE: std::sync::OnceLock<Mutex<HashMap<String, Option<Zeroizing<String>>>>> =
    std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
fn win_cache() -> &'static Mutex<HashMap<String, Option<Zeroizing<String>>>> {
    WIN_TOKEN_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(target_os = "windows")]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        "Windows Credential Manager"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        if let Ok(guard) = win_cache().lock()
            && let Some(cached) = guard.get(account)
        {
            return Ok(cached.clone());
        }

        let res = win_cred::read_secret(KEYRING_SERVICE, account)?.map(Zeroizing::new);
        if let Ok(mut guard) = win_cache().lock() {
            guard.insert(account.to_string(), res.clone());
        }
        Ok(res)
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        win_cred::write_secret(KEYRING_SERVICE, account, token)?;
        if let Ok(mut guard) = win_cache().lock() {
            guard.insert(account.to_string(), Some(Zeroizing::new(token.to_string())));
        }
        Ok(())
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        win_cred::delete_secret(KEYRING_SERVICE, account)?;
        if let Ok(mut guard) = win_cache().lock() {
            guard.insert(account.to_string(), None);
        }
        Ok(())
    }
}

/// Encrypted persistent file-backed refresh-token store for mobile targets without OS keyring daemon.
#[cfg(any(test, not(any(target_os = "macos", target_os = "windows", target_os = "linux"))))]
pub struct EncryptedFileTokenStore {
    base_dir: std::path::PathBuf,
    lock: Mutex<()>,
}

#[cfg(any(test, not(any(target_os = "macos", target_os = "windows", target_os = "linux"))))]
impl EncryptedFileTokenStore {
    pub fn new(base_dir: std::path::PathBuf) -> Self {
        Self {
            base_dir,
            lock: Mutex::new(()),
        }
    }

    fn key_path(&self) -> std::path::PathBuf {
        self.base_dir.join(".device_key")
    }

    fn data_path(&self) -> std::path::PathBuf {
        self.base_dir.join("auth_tokens.enc")
    }

    fn load_or_create_key(&self) -> Result<[u8; 32]> {
        use rand::RngCore;
        std::fs::create_dir_all(&self.base_dir)?;
        let kp = self.key_path();
        if kp.exists() {
            let bytes = std::fs::read(&kp)?;
            if bytes.len() == 32 {
                let mut key = [0u8; 32];
                key.copy_from_slice(&bytes);
                return Ok(key);
            }
        }
        let mut key = [0u8; 32];
        rand::rng().fill_bytes(&mut key);
        std::fs::write(&kp, &key)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&kp, std::fs::Permissions::from_mode(0o600));
        }
        Ok(key)
    }

    fn read_map(&self) -> Result<HashMap<String, String>> {
        use chacha20poly1305::{ChaCha20Poly1305, KeyInit, Nonce, aead::Aead};
        let dp = self.data_path();
        if !dp.exists() {
            return Ok(HashMap::new());
        }
        let raw = std::fs::read(&dp)?;
        if raw.len() < 13 {
            return Ok(HashMap::new());
        }
        let key = self.load_or_create_key()?;
        let cipher = ChaCha20Poly1305::new_from_slice(&key)
            .map_err(|_| anyhow::anyhow!("Invalid cipher key"))?;
        let nonce = Nonce::from_slice(&raw[..12]);
        let pt = cipher
            .decrypt(nonce, &raw[12..])
            .map_err(|_| anyhow::anyhow!("Failed to decrypt mobile token store"))?;
        let map: HashMap<String, String> = serde_json::from_slice(&pt).unwrap_or_default();
        Ok(map)
    }

    fn write_map(&self, map: &HashMap<String, String>) -> Result<()> {
        use chacha20poly1305::{ChaCha20Poly1305, KeyInit, Nonce, aead::Aead};
        use rand::RngCore;
        let key = self.load_or_create_key()?;
        let cipher = ChaCha20Poly1305::new_from_slice(&key)
            .map_err(|_| anyhow::anyhow!("Invalid cipher key"))?;
        let mut nonce_bytes = [0u8; 12];
        rand::rng().fill_bytes(&mut nonce_bytes);
        let pt = serde_json::to_vec(map)?;
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), pt.as_slice())
            .map_err(|_| anyhow::anyhow!("Failed to encrypt mobile token store"))?;
        let mut out = Vec::with_capacity(12 + ct.len());
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ct);
        std::fs::write(self.data_path(), out)?;
        Ok(())
    }
}

#[cfg(any(test, not(any(target_os = "macos", target_os = "windows", target_os = "linux"))))]
impl TokenStore for EncryptedFileTokenStore {
    fn backend_name(&self) -> &'static str {
        "Mobile Encrypted Keystore"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| anyhow::anyhow!("Mobile token store lock poisoned"))?;
        let map = self.read_map()?;
        Ok(map.get(account).cloned().map(Zeroizing::new))
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| anyhow::anyhow!("Mobile token store lock poisoned"))?;
        let mut map = self.read_map().unwrap_or_default();
        map.insert(account.to_string(), token.to_string());
        self.write_map(&map)
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| anyhow::anyhow!("Mobile token store lock poisoned"))?;
        let mut map = self.read_map().unwrap_or_default();
        map.remove(account);
        self.write_map(&map)
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
pub struct OsKeyringStore;

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
impl OsKeyringStore {
    fn resolve_dir() -> Option<std::path::PathBuf> {
        std::env::var_os("FILEPASS_CONFIG_DIR")
            .filter(|v| !v.is_empty())
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|h| std::path::PathBuf::from(h).join(".config").join("filepass"))
            })
    }

    fn backing() -> &'static EncryptedFileTokenStore {
        static STORE: std::sync::OnceLock<EncryptedFileTokenStore> = std::sync::OnceLock::new();
        STORE.get_or_init(|| {
            let dir = Self::resolve_dir().unwrap_or_else(|| std::env::temp_dir().join("skillpass-auth"));
            EncryptedFileTokenStore::new(dir)
        })
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        Self::backing().backend_name()
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        Self::backing().get_refresh_token(account)
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        Self::backing().set_refresh_token(account, token)
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        Self::backing().delete_refresh_token(account)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_file_token_store_roundtrip() {
        let dir = std::env::temp_dir().join(format!("skillpass_enc_store_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = EncryptedFileTokenStore::new(dir.clone());
        assert_eq!(store.get_refresh_token("sub1").unwrap(), None);
        store.set_refresh_token("sub1", "rt_secret_123").unwrap();
        assert_eq!(
            store.get_refresh_token("sub1").unwrap().as_deref().map(|s| s.as_str()),
            Some("rt_secret_123")
        );
        // Persists across new store instances
        let store2 = EncryptedFileTokenStore::new(dir.clone());
        assert_eq!(
            store2.get_refresh_token("sub1").unwrap().as_deref().map(|s| s.as_str()),
            Some("rt_secret_123")
        );
        store2.delete_refresh_token("sub1").unwrap();
        assert_eq!(store2.get_refresh_token("sub1").unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
