pub mod model;
pub mod transfer;
pub mod uri;

pub use model::*;
pub use transfer::*;
pub use uri::*;

#[derive(Debug, Clone)]
pub struct AndroidExternalVolume {
    pub mount_path: String,
    pub label: String,
    pub uuid: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
}

fn unescape_proc_mount_path(raw: &str) -> String {
    raw.replace(r"\040", " ")
        .replace(r"\011", "\t")
        .replace(r"\012", "\n")
        .replace(r"\134", "\\")
}

/// Discovers mounted external USB / SD storage volumes on Android from native StorageManager
/// metadata (`android_volumes.tsv`), `/proc/mounts` `/storage/<UUID>`, and `/storage` fallback.
pub fn discover_android_external_volumes() -> Vec<AndroidExternalVolume> {
    let mut out = Vec::new();
    let mut seen = std::collections::BTreeSet::new();

    // 1. Primary source: Android native StorageManager list written to filesDir/android_volumes.tsv
    let data_dir = std::env::var_os("FILEPASS_MOBILE_HOME")
        .map(std::path::PathBuf::from)
        .and_then(|p| p.parent().map(|pp| pp.to_path_buf()))
        .or_else(|| {
            std::env::var_os("FILEPASS_CONFIG_DIR")
                .map(std::path::PathBuf::from)
                .and_then(|p| p.parent().map(|pp| pp.to_path_buf()))
        });
    if let Some(dir) = data_dir {
        let tsv_path = dir.join("android_volumes.tsv");
        if let Ok(content) = std::fs::read_to_string(tsv_path) {
            for line in content.lines() {
                let parts: Vec<&str> = line.split('\t').collect();
                if parts.len() < 2 {
                    continue;
                }
                let mount = parts[0].trim().to_string();
                if mount.is_empty() || !seen.insert(mount.clone()) {
                    continue;
                }
                let label = if parts[1].trim().is_empty() {
                    std::path::Path::new(&mount)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("USB / SD")
                        .to_string()
                } else {
                    parts[1].trim().to_string()
                };
                let uuid = parts.get(2).map(|s| s.trim().to_string()).unwrap_or_default();
                let total_bytes = parts
                    .get(3)
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(0);
                let available_bytes = parts
                    .get(4)
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .unwrap_or(0);
                out.push(AndroidExternalVolume {
                    mount_path: mount,
                    label,
                    uuid,
                    total_bytes,
                    available_bytes,
                });
            }
        }
    }

    // 2. Fallback: parse `/proc/mounts` for `/storage/<UUID>` or `/mnt/media_rw/<UUID>`
    if let Ok(mounts) = std::fs::read_to_string("/proc/mounts") {
        for line in mounts.lines() {
            let mut fields = line.split_whitespace();
            let _dev = fields.next();
            let Some(raw_mp) = fields.next() else {
                continue;
            };
            let mp = unescape_proc_mount_path(raw_mp);
            let is_storage_ext = mp.starts_with("/storage/")
                && !mp.starts_with("/storage/emulated")
                && !mp.starts_with("/storage/self")
                && mp["/storage/".len()..].matches('/').count() == 0;
            let is_media_rw = mp.starts_with("/mnt/media_rw/")
                && mp["/mnt/media_rw/".len()..].matches('/').count() == 0;
            if (is_storage_ext || is_media_rw)
                && std::fs::read_dir(&mp).is_ok()
                && seen.insert(mp.clone())
            {
                let name = std::path::Path::new(&mp)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("USB / SD")
                    .to_string();
                out.push(AndroidExternalVolume {
                    mount_path: mp,
                    label: format!("USB / {name}"),
                    uuid: name,
                    total_bytes: 0,
                    available_bytes: 0,
                });
            }
        }
    }

    // 3. Final fallback: direct `/storage` scan where SELinux allows
    if let Ok(rd) = std::fs::read_dir("/storage") {
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == "emulated" || name == "self" || name.starts_with('.') {
                continue;
            }
            let p = entry.path();
            if p.is_dir() {
                let mp = p.to_string_lossy().to_string();
                if seen.insert(mp.clone()) {
                    out.push(AndroidExternalVolume {
                        mount_path: mp,
                        label: format!("USB / {name}"),
                        uuid: name,
                        total_bytes: 0,
                        available_bytes: 0,
                    });
                }
            }
        }
    }

    out
}
