use std::fs::File;
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExifMeta {
    pub date_taken: Option<String>,
    pub camera_model: Option<String>,
    pub camera_make: Option<String>,
}

fn read_u16(buf: &[u8], offset: usize, little_endian: bool) -> Option<u16> {
    let b = buf.get(offset..offset + 2)?;
    Some(if little_endian {
        u16::from_le_bytes([b[0], b[1]])
    } else {
        u16::from_be_bytes([b[0], b[1]])
    })
}

fn read_u32(buf: &[u8], offset: usize, little_endian: bool) -> Option<u32> {
    let b = buf.get(offset..offset + 4)?;
    Some(if little_endian {
        u32::from_le_bytes([b[0], b[1], b[2], b[3]])
    } else {
        u32::from_be_bytes([b[0], b[1], b[2], b[3]])
    })
}

fn read_ascii_tag(
    tiff: &[u8],
    entry_offset: usize,
    count: usize,
    little_endian: bool,
) -> Option<String> {
    if count == 0 || count > 256 {
        return None;
    }
    let slice = if count <= 4 {
        tiff.get(entry_offset + 8..entry_offset + 8 + count)?
    } else {
        let ptr = read_u32(tiff, entry_offset + 8, little_endian)? as usize;
        tiff.get(ptr..ptr + count)?
    };
    let s = String::from_utf8_lossy(slice)
        .trim_end_matches('\0')
        .trim()
        .to_string();
    if s.is_empty() { None } else { Some(s) }
}

fn format_exif_date(raw: &str) -> String {
    // Converts "2025:06:12 14:30:05" -> "2025-06-12_143005"
    let clean = raw.trim();
    if clean.len() >= 19 {
        let d = &clean[0..10].replace(':', "-");
        let t = &clean[11..19].replace(':', "");
        return format!("{d}_{t}");
    }
    clean.replace([':', ' '], "-")
}

fn parse_ifd(
    tiff: &[u8],
    ifd_offset: usize,
    little_endian: bool,
    meta: &mut ExifMeta,
    exif_ifd_ptr: &mut Option<usize>,
) {
    let Some(count) = read_u16(tiff, ifd_offset, little_endian) else {
        return;
    };
    let count = (count as usize).min(200);
    for i in 0..count {
        let entry = ifd_offset + 2 + i * 12;
        if entry + 12 > tiff.len() {
            break;
        }
        let Some(tag) = read_u16(tiff, entry, little_endian) else {
            continue;
        };
        let Some(val_type) = read_u16(tiff, entry + 2, little_endian) else {
            continue;
        };
        let Some(val_count) = read_u32(tiff, entry + 4, little_endian) else {
            continue;
        };

        match tag {
            0x010F if val_type == 2 => {
                if meta.camera_make.is_none() {
                    meta.camera_make = read_ascii_tag(tiff, entry, val_count as usize, little_endian);
                }
            }
            0x0110 if val_type == 2 => {
                if meta.camera_model.is_none() {
                    meta.camera_model =
                        read_ascii_tag(tiff, entry, val_count as usize, little_endian);
                }
            }
            0x0132 if val_type == 2 => {
                if meta.date_taken.is_none()
                    && let Some(raw) = read_ascii_tag(tiff, entry, val_count as usize, little_endian)
                {
                    meta.date_taken = Some(format_exif_date(&raw));
                }
            }
            0x9003 if val_type == 2 => {
                if let Some(raw) = read_ascii_tag(tiff, entry, val_count as usize, little_endian) {
                    meta.date_taken = Some(format_exif_date(&raw));
                }
            }
            0x8769 => {
                if let Some(ptr) = read_u32(tiff, entry + 8, little_endian) {
                    *exif_ifd_ptr = Some(ptr as usize);
                }
            }
            _ => {}
        }
    }
}

/// Extracts basic EXIF capture date and camera make/model from JPEG APP1 headers without external deps.
pub fn extract_jpeg_exif(path: &Path) -> Option<ExifMeta> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "jpg" && ext != "jpeg" {
        return None;
    }

    let mut f = File::open(path).ok()?;
    let mut buf = vec![0u8; 128 * 1024];
    let n = f.read(&mut buf).ok()?;
    buf.truncate(n);

    if buf.len() < 4 || buf[0] != 0xFF || buf[1] != 0xD8 {
        return None;
    }

    let mut pos = 2usize;
    while pos + 4 <= buf.len() {
        if buf[pos] != 0xFF {
            pos += 1;
            continue;
        }
        while pos < buf.len() && buf[pos] == 0xFF {
            pos += 1;
        }
        if pos >= buf.len() {
            break;
        }
        let marker = buf[pos];
        pos += 1;
        // SOS (Start of Scan) or EOI
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        if pos + 2 > buf.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([buf[pos], buf[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > buf.len() {
            break;
        }
        let seg_data = &buf[pos + 2..pos + seg_len];
        if marker == 0xE1 && seg_data.starts_with(b"Exif\0\0") && seg_data.len() >= 14 {
            let tiff = &seg_data[6..];
            let little_endian = match &tiff[0..2] {
                b"II" => true,
                b"MM" => false,
                _ => return None,
            };
            if read_u16(tiff, 2, little_endian) != Some(42) {
                return None;
            }
            let ifd0 = read_u32(tiff, 4, little_endian)? as usize;
            let mut meta = ExifMeta::default();
            let mut exif_ifd = None;
            parse_ifd(tiff, ifd0, little_endian, &mut meta, &mut exif_ifd);
            if let Some(sub_off) = exif_ifd {
                let mut ignored = None;
                parse_ifd(tiff, sub_off, little_endian, &mut meta, &mut ignored);
            }
            if meta.date_taken.is_some()
                || meta.camera_model.is_some()
                || meta.camera_make.is_some()
            {
                return Some(meta);
            }
            return None;
        }
        pos += seg_len;
    }

    None
}
