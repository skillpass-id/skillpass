#![cfg(not(mobile))]

use std::path::PathBuf;
use tauri::Manager;

const AUTOSTART_DISABLED_MARKER: &str = "autostart.disabled";

#[cfg(target_os = "windows")]
mod win_reg {
    use std::ffi::c_void;
    use std::ptr;

    type HKEY = *mut c_void;

    const HKEY_CURRENT_USER: HKEY = 0x8000_0001u32 as i32 as isize as HKEY;
    const KEY_READ: u32 = 0x20019;
    const KEY_WRITE: u32 = 0x20006;
    const REG_SZ: u32 = 1;
    const ERROR_SUCCESS: i32 = 0;

    const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "SkillPass Space";

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            h_key: HKEY,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut HKEY,
        ) -> i32;
        fn RegCreateKeyExW(
            h_key: HKEY,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *mut u16,
            dw_options: u32,
            sam_desired: u32,
            lp_security_attributes: *mut c_void,
            phk_result: *mut HKEY,
            lpdw_disposition: *mut u32,
        ) -> i32;
        fn RegQueryValueExW(
            h_key: HKEY,
            lp_value_name: *const u16,
            lp_reserved: *mut u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            h_key: HKEY,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> i32;
        fn RegDeleteValueW(h_key: HKEY, lp_value_name: *const u16) -> i32;
        fn RegCloseKey(h_key: HKEY) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn is_run_enabled() -> bool {
        let subkey = to_wide(RUN_SUBKEY);
        let value = to_wide(VALUE_NAME);
        let mut hkey: HKEY = ptr::null_mut();
        // SAFETY: Valid Win32 registry key query with NUL-terminated UTF-16 strings.
        unsafe {
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
                != ERROR_SUCCESS
            {
                return false;
            }
            let mut size: u32 = 0;
            let rc = RegQueryValueExW(
                hkey,
                value.as_ptr(),
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                &mut size,
            );
            RegCloseKey(hkey);
            rc == ERROR_SUCCESS && size > 2
        }
    }

    pub fn set_run_value(cmd_val: Option<&str>) -> Result<(), String> {
        let subkey = to_wide(RUN_SUBKEY);
        let value = to_wide(VALUE_NAME);
        let mut hkey: HKEY = ptr::null_mut();
        // SAFETY: Valid Win32 registry write/delete with NUL-terminated UTF-16 strings.
        unsafe {
            match cmd_val {
                Some(cmd) => {
                    let rc = RegCreateKeyExW(
                        HKEY_CURRENT_USER,
                        subkey.as_ptr(),
                        0,
                        ptr::null_mut(),
                        0,
                        KEY_WRITE,
                        ptr::null_mut(),
                        &mut hkey,
                        ptr::null_mut(),
                    );
                    if rc != ERROR_SUCCESS {
                        return Err(format!("RegCreateKeyExW failed with error {rc}"));
                    }
                    let wide_cmd = to_wide(cmd);
                    let byte_len = (wide_cmd.len() * std::mem::size_of::<u16>()) as u32;
                    let wr = RegSetValueExW(
                        hkey,
                        value.as_ptr(),
                        0,
                        REG_SZ,
                        wide_cmd.as_ptr() as *const u8,
                        byte_len,
                    );
                    RegCloseKey(hkey);
                    if wr != ERROR_SUCCESS {
                        return Err(format!("RegSetValueExW failed with error {wr}"));
                    }
                }
                None => {
                    if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_WRITE, &mut hkey)
                        == ERROR_SUCCESS
                    {
                        let _ = RegDeleteValueW(hkey, value.as_ptr());
                        RegCloseKey(hkey);
                    }
                }
            }
        }
        Ok(())
    }
}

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
        return win_reg::is_run_enabled();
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
        if enabled {
            let cmd_val = format!("\"{}\" --autostart", exe_str);
            win_reg::set_run_value(Some(&cmd_val))?;
        } else {
            win_reg::set_run_value(None)?;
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
  <key>AssociatedBundleIdentifiers</key>
  <array>
    <string>space.skillpass.desktop</string>
  </array>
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
