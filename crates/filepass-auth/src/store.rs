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

/// Native Windows Credential Manager via PasswordVault (account via env, secret strictly via stdin).
#[cfg(target_os = "windows")]
pub struct OsKeyringStore;

#[cfg(target_os = "windows")]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        "Windows Credential Manager"
    }

    fn get_refresh_token(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
        use std::process::Command;
        let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime] | Out-Null
$vault = New-Object Windows.Security.Credentials.PasswordVault
try {
  $cred = $vault.Retrieve($env:SKILLPASS_SERVICE, $env:SKILLPASS_ACCOUNT)
  $cred.RetrievePassword()
  [Console]::Out.Write($cred.Password)
} catch {
  exit 3
}
"#;
        let out = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("SKILLPASS_SERVICE", KEYRING_SERVICE)
            .env("SKILLPASS_ACCOUNT", account)
            .output()?;
        if !out.status.success() {
            if out.status.code() == Some(3) {
                return Ok(None);
            }
            anyhow::bail!(
                "Windows Credential Manager read failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        let s = String::from_utf8(out.stdout)?;
        if s.is_empty() {
            Ok(None)
        } else {
            Ok(Some(Zeroizing::new(s)))
        }
    }

    fn set_refresh_token(&self, account: &str, token: &str) -> Result<()> {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let script = r#"
$ErrorActionPreference = 'Stop'
[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime] | Out-Null
$secret = [Console]::In.ReadToEnd()
$vault = New-Object Windows.Security.Credentials.PasswordVault
try {
  $old = $vault.Retrieve($env:SKILLPASS_SERVICE, $env:SKILLPASS_ACCOUNT)
  $vault.Remove($old)
} catch {}
$cred = New-Object Windows.Security.Credentials.PasswordCredential($env:SKILLPASS_SERVICE, $env:SKILLPASS_ACCOUNT, $secret)
$vault.Add($cred)
"#;
        let mut child = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("SKILLPASS_SERVICE", KEYRING_SERVICE)
            .env("SKILLPASS_ACCOUNT", account)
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
                "Windows Credential Manager write failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
        Ok(())
    }

    fn delete_refresh_token(&self, account: &str) -> Result<()> {
        use std::process::Command;
        let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime] | Out-Null
$vault = New-Object Windows.Security.Credentials.PasswordVault
$old = $vault.Retrieve($env:SKILLPASS_SERVICE, $env:SKILLPASS_ACCOUNT)
if ($old) { $vault.Remove($old) }
"#;
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("SKILLPASS_SERVICE", KEYRING_SERVICE)
            .env("SKILLPASS_ACCOUNT", account)
            .output()?;
        Ok(())
    }
}

/// Fallback unit-struct store on mobile/embedded targets without desktop keyring integration.
#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
pub struct OsKeyringStore;

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
impl OsKeyringStore {
    fn backing() -> &'static MemoryTokenStore {
        static STORE: std::sync::OnceLock<MemoryTokenStore> = std::sync::OnceLock::new();
        STORE.get_or_init(MemoryTokenStore::new)
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
impl TokenStore for OsKeyringStore {
    fn backend_name(&self) -> &'static str {
        "Mobile Memory Store"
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
