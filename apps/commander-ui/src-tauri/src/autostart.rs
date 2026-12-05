#![cfg(not(mobile))]

use std::path::PathBuf;
use tauri::Manager;

const AUTOSTART_DISABLED_MARKER: &str = "autostart.disabled";

#[cfg(target_os = "windows")]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const RUN_VALUE_NAME: &str = "SkillPass Space";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn marker_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .or_else(|_| app.path().app_data_dir())
        .ok()
        .map(|d| d.join(AUTOSTART_DISABLED_MARKER))
}

#[cfg(target_os = "macos")]
fn launch_agent_path() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .map(|h| h.join("Library/LaunchAgents/space.skillpass.desktop.plist"))
}

#[cfg(target_os = "linux")]
fn linux_desktop_entry_path() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("autostart/skillpass-space.desktop"))
}

#[cfg(target_os = "macos")]
fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn is_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        return std::process::Command::new("reg")
            .args(["query", RUN_KEY, "/v", RUN_VALUE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    }

    #[cfg(target_os = "macos")]
    {
        return launch_agent_path().is_some_and(|p| p.exists());
    }

    #[cfg(target_os = "linux")]
    {
        return linux_desktop_entry_path().is_some_and(|p| p.exists());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        false
    }
}

pub fn set_enabled(app: &tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    if let Some(marker) = marker_path(app) {
        if enabled {
            let _ = std::fs::remove_file(&marker);
        } else {
            if let Some(parent) = marker.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::write(&marker, b"disabled\n");
        }
    }

    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_str = exe.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            let cmd_val = format!("\"{}\" --autostart", exe_str);
            let out = std::process::Command::new("reg")
                .args([
                    "add",
                    RUN_KEY,
                    "/v",
                    RUN_VALUE_NAME,
                    "/t",
                    "REG_SZ",
                    "/d",
                    &cmd_val,
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).to_string());
            }
        } else {
            let _ = std::process::Command::new("reg")
                .args(["delete", RUN_KEY, "/v", RUN_VALUE_NAME, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
        return Ok(enabled);
    }

    #[cfg(target_os = "macos")]
    {
        let path = launch_agent_path().ok_or_else(|| "HOME not set".to_string())?;
        if enabled {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let escaped_exe = xml_escape(&exe_str);
            let plist = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>space.skillpass.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>{escaped_exe}</string>
    <string>--autostart</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
</dict>
</plist>
"#
            );
            std::fs::write(&path, plist).map_err(|e| e.to_string())?;
        } else if path.exists() {
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
        return Ok(enabled);
    }

    #[cfg(target_os = "linux")]
    {
        let path = linux_desktop_entry_path().ok_or_else(|| "HOME not set".to_string())?;
        if enabled {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let desktop = format!(
                "[Desktop Entry]\nType=Application\nName=SkillPass Space\nExec=\"{exe_str}\" --autostart\nX-GNOME-Autostart-enabled=true\n"
            );
            std::fs::write(&path, desktop).map_err(|e| e.to_string())?;
        } else if path.exists() {
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
        return Ok(enabled);
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = exe_str;
        Err("Autostart is not supported on this platform".to_string())
    }
}

pub fn ensure_default_enabled(app: &tauri::AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let disabled_by_user = marker_path(app).is_some_and(|p| p.exists());
    if !disabled_by_user {
        let _ = set_enabled(app, true);
    }
}
