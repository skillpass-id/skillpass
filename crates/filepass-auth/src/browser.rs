#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use std::process::Command;

use anyhow::{Result, bail};
use url::Url;

/// Launches URLs in the OS default browser (never inside an embedded WebView).
pub trait BrowserOpener: Send + Sync {
    fn open(&self, url: &str) -> Result<()>;
}

pub struct SystemBrowserOpener;

pub fn validate_browser_url(raw: &str) -> Result<Url> {
    let parsed = Url::parse(raw)?;
    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" => {
            let host = parsed.host_str().unwrap_or_default();
            if host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]" {
                Ok(parsed)
            } else {
                bail!("Refusing to open non-loopback HTTP auth URL in system browser: {host}");
            }
        }
        other => bail!("Unsupported browser URL scheme: {other}"),
    }
}

impl BrowserOpener for SystemBrowserOpener {
    fn open(&self, url: &str) -> Result<()> {
        let parsed = validate_browser_url(url)?;
        let safe_url = parsed.as_str();

        #[cfg(target_os = "macos")]
        {
            Command::new("open").arg(safe_url).spawn()?;
            return Ok(());
        }

        #[cfg(target_os = "windows")]
        {
            Command::new("cmd")
                .args(["/C", "start", "", safe_url])
                .spawn()?;
            return Ok(());
        }

        #[cfg(target_os = "linux")]
        {
            Command::new("xdg-open").arg(safe_url).spawn()?;
            return Ok(());
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        {
            let _ = safe_url;
            bail!("System browser launch is not supported on this platform");
        }
    }
}
