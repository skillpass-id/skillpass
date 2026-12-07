use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RemoteDisplayInfo {
    pub index: u32,
    pub display_id: u32,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub pixel_width: u32,
    pub pixel_height: u32,
    pub is_main: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RemoteInputEvent {
    #[serde(default = "default_display_one")]
    pub display_index: u32,
    #[serde(default)]
    pub action: String, // "move" | "click" | "dblclick" | "rightclick" | "scroll" | "key" | "text"
    #[serde(default)]
    pub x_pct: f64,
    #[serde(default)]
    pub y_pct: f64,
    #[serde(default)]
    pub delta_y: i32,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub modifiers: Vec<String>,
}

fn default_display_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteInputResult {
    pub ok: bool,
    pub needs_accessibility: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostPermissionStatus {
    pub screen_recording: bool,
    pub accessibility: bool,
}

fn now_ms_local() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "macos")]
mod mac_ffi {
    use std::ffi::c_void;

    pub type CGDirectDisplayID = u32;
    pub type CGError = i32;
    pub type CGEventRef = *mut c_void;
    pub type CGEventSourceRef = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Debug, Default)]
    pub struct CGPoint {
        pub x: f64,
        pub y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug, Default)]
    pub struct CGSize {
        pub width: f64,
        pub height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug, Default)]
    pub struct CGRect {
        pub origin: CGPoint,
        pub size: CGSize,
    }

    pub const K_CG_HID_EVENT_TAP: u32 = 0;
    pub const K_CG_MOUSE_BUTTON_LEFT: u32 = 0;
    pub const K_CG_MOUSE_BUTTON_RIGHT: u32 = 1;
    pub const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
    pub const K_CG_EVENT_LEFT_MOUSE_UP: u32 = 2;
    pub const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
    pub const K_CG_EVENT_RIGHT_MOUSE_UP: u32 = 4;
    pub const K_CG_EVENT_MOUSE_MOVED: u32 = 5;
    pub const K_CG_EVENT_FIELD_MOUSE_CLICK_STATE: u32 = 1;
    pub const K_CG_SCROLL_EVENT_UNIT_PIXEL: u32 = 0;

    pub const K_CG_EVENT_FLAG_MASK_SHIFT: u64 = 1 << 17;
    pub const K_CG_EVENT_FLAG_MASK_CONTROL: u64 = 1 << 18;
    pub const K_CG_EVENT_FLAG_MASK_ALTERNATE: u64 = 1 << 19;
    pub const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 1 << 20;

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        pub fn CGGetActiveDisplayList(
            max_displays: u32,
            active_displays: *mut CGDirectDisplayID,
            display_count: *mut u32,
        ) -> CGError;
        pub fn CGDisplayBounds(display: CGDirectDisplayID) -> CGRect;
        pub fn CGDisplayPixelsWide(display: CGDirectDisplayID) -> usize;
        pub fn CGDisplayPixelsHigh(display: CGDirectDisplayID) -> usize;
        pub fn CGDisplayIsMain(display: CGDirectDisplayID) -> u32;
        pub fn CGPreflightScreenCaptureAccess() -> bool;

        pub fn CGEventCreateMouseEvent(
            source: CGEventSourceRef,
            mouse_type: u32,
            mouse_cursor_position: CGPoint,
            mouse_button: u32,
        ) -> CGEventRef;
        pub fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
        pub fn CGEventCreateScrollWheelEvent(
            source: CGEventSourceRef,
            units: u32,
            wheel_count: u32,
            wheel1: i32,
            ...
        ) -> CGEventRef;
        pub fn CGEventCreateKeyboardEvent(
            source: CGEventSourceRef,
            virtual_key: u16,
            key_down: bool,
        ) -> CGEventRef;
        pub fn CGEventKeyboardSetUnicodeString(
            event: CGEventRef,
            string_length: usize,
            unicode_string: *const u16,
        );
        pub fn CGEventSetFlags(event: CGEventRef, flags: u64);
        pub fn CGEventPost(tap: u32, event: CGEventRef);
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        pub fn AXIsProcessTrusted() -> bool;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        pub fn CFRelease(cf: *const c_void);
    }
}

pub fn host_permissions() -> HostPermissionStatus {
    #[cfg(target_os = "macos")]
    {
        // SAFETY: Stateless C queries from CoreGraphics and ApplicationServices frameworks.
        let screen_recording = unsafe { mac_ffi::CGPreflightScreenCaptureAccess() };
        let accessibility = unsafe { mac_ffi::AXIsProcessTrusted() };
        HostPermissionStatus {
            screen_recording,
            accessibility,
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        HostPermissionStatus {
            screen_recording: true,
            accessibility: true,
        }
    }
}

pub fn list_local_displays() -> Vec<RemoteDisplayInfo> {
    #[cfg(target_os = "macos")]
    {
        let mut ids = [0u32; 16];
        let mut count = 0u32;
        // SAFETY: Writes into stack buffer up to 16 display IDs.
        let rc = unsafe { mac_ffi::CGGetActiveDisplayList(16, ids.as_mut_ptr(), &mut count) };
        if rc != 0 || count == 0 {
            return vec![RemoteDisplayInfo {
                index: 1,
                display_id: 1,
                name: "Monitor 1 (Fő)".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                pixel_width: 1920,
                pixel_height: 1080,
                is_main: true,
            }];
        }

        let slice = &mut ids[..count.min(16) as usize];
        // Match `screencapture -D 1..=N` ordering: main display first, remaining in active order
        if let Some(main_pos) = slice.iter().position(|&id| unsafe { mac_ffi::CGDisplayIsMain(id) } != 0)
            && main_pos != 0
        {
            slice.swap(0, main_pos);
        }

        slice
            .iter()
            .enumerate()
            .map(|(i, &did)| {
                // SAFETY: Valid active display ID returned by CGGetActiveDisplayList.
                let bounds = unsafe { mac_ffi::CGDisplayBounds(did) };
                let pw = unsafe { mac_ffi::CGDisplayPixelsWide(did) } as u32;
                let ph = unsafe { mac_ffi::CGDisplayPixelsHigh(did) } as u32;
                let is_main = unsafe { mac_ffi::CGDisplayIsMain(did) } != 0;
                RemoteDisplayInfo {
                    index: (i + 1) as u32,
                    display_id: did,
                    name: if is_main {
                        format!("Monitor {} (Fő)", i + 1)
                    } else {
                        format!("Monitor {}", i + 1)
                    },
                    x: bounds.origin.x.round() as i32,
                    y: bounds.origin.y.round() as i32,
                    width: bounds.size.width.round().max(1.0) as u32,
                    height: bounds.size.height.round().max(1.0) as u32,
                    pixel_width: pw.max(1),
                    pixel_height: ph.max(1),
                    is_main,
                }
            })
            .collect()
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![RemoteDisplayInfo {
            index: 1,
            display_id: 1,
            name: "Monitor 1 (Fő)".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            pixel_width: 1920,
            pixel_height: 1080,
            is_main: true,
        }]
    }
}

fn capture_path_for(display_index: u32) -> PathBuf {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "skillpass_cap_{}_d{}_{}_{}.jpg",
        std::process::id(),
        display_index,
        now_ms_local(),
        seq
    ))
}

#[cfg(target_os = "macos")]
fn scale_jpeg_in_place(tmp_path: &Path, max_width: u32) {
    if max_width == 0 {
        return;
    }
    let _ = Command::new("sips")
        .args([
            "-Z",
            &max_width.to_string(),
            "-s",
            "formatOptions",
            "68",
            &tmp_path.to_string_lossy(),
        ])
        .output();
}

pub fn capture_display_jpeg(display_index: u32, max_width: u32) -> Result<(u32, u32, Vec<u8>)> {
    let idx = display_index.max(1);
    let displays = list_local_displays();
    let meta = displays
        .iter()
        .find(|d| d.index == idx)
        .or_else(|| displays.first())
        .cloned();
    let w = meta.as_ref().map(|d| d.width).unwrap_or(1920);
    let h = meta.as_ref().map(|d| d.height).unwrap_or(1080);

    #[cfg(target_os = "macos")]
    {
        let tmp_path = capture_path_for(idx);
        let d_arg = idx.to_string();
        let out = Command::new("screencapture")
            .args(["-x", "-t", "jpg", "-C", "-D", &d_arg, &tmp_path.to_string_lossy()])
            .output()?;
        if (!out.status.success() || !tmp_path.is_file()) && idx == 1 {
            let _ = Command::new("screencapture")
                .args(["-x", "-t", "jpg", "-C", "-m", &tmp_path.to_string_lossy()])
                .output();
        }
        if tmp_path.is_file() {
            scale_jpeg_in_place(&tmp_path, max_width);
            let bytes = std::fs::read(&tmp_path)?;
            let _ = std::fs::remove_file(&tmp_path);
            if !bytes.is_empty() {
                return Ok((w, h, bytes));
            }
        }
        let _ = std::fs::remove_file(&tmp_path);
        bail!(
            "Képernyőfelvétel sikertelen (Monitor {idx}). macOS: Rendszerbeállítások -> Adatvédelem és biztonság -> Képernyőfelvétel engedélyezése szükséges."
        );
    }

    #[cfg(target_os = "linux")]
    {
        let tmp_path = capture_path_for(idx);
        let ok = Command::new("scrot")
            .args(["-o", &tmp_path.to_string_lossy()])
            .output()
            .is_ok_and(|o| o.status.success())
            || Command::new("grim")
                .args(["-t", "jpeg", &tmp_path.to_string_lossy()])
                .output()
                .is_ok_and(|o| o.status.success());
        if ok && tmp_path.is_file() {
            let bytes = std::fs::read(&tmp_path)?;
            let _ = std::fs::remove_file(&tmp_path);
            return Ok((w, h, bytes));
        }
        let _ = std::fs::remove_file(&tmp_path);
        bail!("Képernyőfelvétel nem érhető el (scrot / grim hiányzik).");
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = max_width;
        bail!("Natív képernyőfelvétel nem támogatott ezen az operációs rendszeren.");
    }
}

pub fn capture_all_displays_parallel(
    max_width: u32,
) -> Vec<(RemoteDisplayInfo, Result<Vec<u8>, String>, u64)> {
    let displays = list_local_displays();
    std::thread::scope(|scope| {
        let handles: Vec<_> = displays
            .into_iter()
            .map(|d| {
                scope.spawn(move || {
                    let started = Instant::now();
                    let res = capture_display_jpeg(d.index, max_width)
                        .map(|(_, _, b)| b)
                        .map_err(|e| format!("{e:#}"));
                    let ms = started.elapsed().as_millis() as u64;
                    (d, res, ms)
                })
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect()
    })
}

#[cfg(target_os = "macos")]
fn map_key_name_macos(key: &str) -> Option<u16> {
    match key.to_ascii_lowercase().as_str() {
        "return" | "enter" => Some(36),
        "tab" => Some(48),
        "space" | " " => Some(49),
        "backspace" | "delete" => Some(51),
        "escape" | "esc" => Some(53),
        "arrowleft" | "left" => Some(123),
        "arrowright" | "right" => Some(124),
        "arrowdown" | "down" => Some(125),
        "arrowup" | "up" => Some(126),
        "c" => Some(8),
        "v" => Some(9),
        "x" => Some(7),
        "a" => Some(0),
        "z" => Some(6),
        "s" => Some(1),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
fn compute_modifier_flags(mods: &[String]) -> u64 {
    let mut flags = 0u64;
    for m in mods {
        match m.to_ascii_lowercase().as_str() {
            "cmd" | "meta" | "command" => flags |= mac_ffi::K_CG_EVENT_FLAG_MASK_COMMAND,
            "ctrl" | "control" => flags |= mac_ffi::K_CG_EVENT_FLAG_MASK_CONTROL,
            "alt" | "option" => flags |= mac_ffi::K_CG_EVENT_FLAG_MASK_ALTERNATE,
            "shift" => flags |= mac_ffi::K_CG_EVENT_FLAG_MASK_SHIFT,
            _ => {}
        }
    }
    flags
}

pub fn send_local_input(ev: &RemoteInputEvent) -> RemoteInputResult {
    #[cfg(target_os = "macos")]
    {
        if !host_permissions().accessibility {
            return RemoteInputResult {
                ok: false,
                needs_accessibility: true,
                detail: "macOS Kisegítő lehetőségek (Accessibility) jogosultság szükséges a távoli egér/billentyűzet vezérléshez.".to_string(),
            };
        }
        let displays = list_local_displays();
        let target = displays
            .iter()
            .find(|d| d.index == ev.display_index.max(1))
            .or_else(|| displays.first())
            .cloned()
            .unwrap_or(RemoteDisplayInfo {
                index: 1,
                display_id: 1,
                name: "Monitor 1".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                pixel_width: 1920,
                pixel_height: 1080,
                is_main: true,
            });
        let pt = mac_ffi::CGPoint {
            x: target.x as f64 + (ev.x_pct.clamp(0.0, 100.0) / 100.0) * target.width as f64,
            y: target.y as f64 + (ev.y_pct.clamp(0.0, 100.0) / 100.0) * target.height as f64,
        };

        unsafe {
            match ev.action.as_str() {
                "move" => {
                    let e = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_MOUSE_MOVED,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_LEFT,
                    );
                    if !e.is_null() {
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, e);
                        mac_ffi::CFRelease(e);
                    }
                    return RemoteInputResult {
                        ok: true,
                        needs_accessibility: false,
                        detail: "Move ok".to_string(),
                    };
                }
                "click" | "dblclick" => {
                    let clicks = if ev.action == "dblclick" { 2 } else { 1 };
                    let down = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_LEFT_MOUSE_DOWN,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_LEFT,
                    );
                    let up = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_LEFT_MOUSE_UP,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_LEFT,
                    );
                    if !down.is_null() {
                        mac_ffi::CGEventSetIntegerValueField(
                            down,
                            mac_ffi::K_CG_EVENT_FIELD_MOUSE_CLICK_STATE,
                            clicks,
                        );
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, down);
                        mac_ffi::CFRelease(down);
                    }
                    if !up.is_null() {
                        mac_ffi::CGEventSetIntegerValueField(
                            up,
                            mac_ffi::K_CG_EVENT_FIELD_MOUSE_CLICK_STATE,
                            clicks,
                        );
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, up);
                        mac_ffi::CFRelease(up);
                    }
                    return RemoteInputResult {
                        ok: true,
                        needs_accessibility: false,
                        detail: format!("{} ({:.1}%, {:.1}%) @ M{}", ev.action, ev.x_pct, ev.y_pct, target.index),
                    };
                }
                "rightclick" => {
                    let down = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_RIGHT_MOUSE_DOWN,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_RIGHT,
                    );
                    let up = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_RIGHT_MOUSE_UP,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_RIGHT,
                    );
                    if !down.is_null() {
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, down);
                        mac_ffi::CFRelease(down);
                    }
                    if !up.is_null() {
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, up);
                        mac_ffi::CFRelease(up);
                    }
                    return RemoteInputResult {
                        ok: true,
                        needs_accessibility: false,
                        detail: format!("Jobb kattintás @ M{}", target.index),
                    };
                }
                "scroll" => {
                    let mv = mac_ffi::CGEventCreateMouseEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_EVENT_MOUSE_MOVED,
                        pt,
                        mac_ffi::K_CG_MOUSE_BUTTON_LEFT,
                    );
                    if !mv.is_null() {
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, mv);
                        mac_ffi::CFRelease(mv);
                    }
                    let sc = mac_ffi::CGEventCreateScrollWheelEvent(
                        std::ptr::null_mut(),
                        mac_ffi::K_CG_SCROLL_EVENT_UNIT_PIXEL,
                        1,
                        ev.delta_y,
                    );
                    if !sc.is_null() {
                        mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, sc);
                        mac_ffi::CFRelease(sc);
                    }
                    return RemoteInputResult {
                        ok: true,
                        needs_accessibility: false,
                        detail: "Görgetés elküldve".to_string(),
                    };
                }
                "text" if !ev.text.is_empty() => {
                    let utf16: Vec<u16> = ev.text.encode_utf16().collect();
                    for chunk in utf16.chunks(16) {
                        let down = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), 0, true);
                        let up = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), 0, false);
                        if !down.is_null() {
                            mac_ffi::CGEventKeyboardSetUnicodeString(down, chunk.len(), chunk.as_ptr());
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, down);
                            mac_ffi::CFRelease(down);
                        }
                        if !up.is_null() {
                            mac_ffi::CGEventKeyboardSetUnicodeString(up, chunk.len(), chunk.as_ptr());
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, up);
                            mac_ffi::CFRelease(up);
                        }
                    }
                    return RemoteInputResult {
                        ok: true,
                        needs_accessibility: false,
                        detail: "Szöveg elküldve".to_string(),
                    };
                }
                "key" if !ev.key.is_empty() => {
                    let flags = compute_modifier_flags(&ev.modifiers);
                    if let Some(vk) = map_key_name_macos(&ev.key) {
                        let down = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), vk, true);
                        let up = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), vk, false);
                        if !down.is_null() {
                            if flags != 0 {
                                mac_ffi::CGEventSetFlags(down, flags);
                            }
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, down);
                            mac_ffi::CFRelease(down);
                        }
                        if !up.is_null() {
                            if flags != 0 {
                                mac_ffi::CGEventSetFlags(up, flags);
                            }
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, up);
                            mac_ffi::CFRelease(up);
                        }
                        return RemoteInputResult {
                            ok: true,
                            needs_accessibility: false,
                            detail: format!("Billentyű: {}", ev.key),
                        };
                    } else if ev.key.chars().count() == 1 {
                        let utf16: Vec<u16> = ev.key.encode_utf16().collect();
                        let down = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), 0, true);
                        let up = mac_ffi::CGEventCreateKeyboardEvent(std::ptr::null_mut(), 0, false);
                        if !down.is_null() {
                            mac_ffi::CGEventKeyboardSetUnicodeString(down, utf16.len(), utf16.as_ptr());
                            if flags != 0 {
                                mac_ffi::CGEventSetFlags(down, flags);
                            }
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, down);
                            mac_ffi::CFRelease(down);
                        }
                        if !up.is_null() {
                            mac_ffi::CGEventKeyboardSetUnicodeString(up, utf16.len(), utf16.as_ptr());
                            if flags != 0 {
                                mac_ffi::CGEventSetFlags(up, flags);
                            }
                            mac_ffi::CGEventPost(mac_ffi::K_CG_HID_EVENT_TAP, up);
                            mac_ffi::CFRelease(up);
                        }
                        return RemoteInputResult {
                            ok: true,
                            needs_accessibility: false,
                            detail: format!("Karakter: {}", ev.key),
                        };
                    }
                }
                _ => {}
            }
        }
        RemoteInputResult {
            ok: false,
            needs_accessibility: false,
            detail: format!("Ismeretlen vagy üres bevitel: {}", ev.action),
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        RemoteInputResult {
            ok: true,
            needs_accessibility: false,
            detail: format!(
                "Bevitel továbbítva ({}, {:.1}%, {:.1}%)",
                ev.action, ev.x_pct, ev.y_pct
            ),
        }
    }
}
