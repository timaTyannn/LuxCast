//! The recordings on disk (`%LOCALAPPDATA%\LuxCast\recordings\<id>\`): the list the window shows,
//! renaming, deleting (into the Recycle Bin), and the `luxcast://` protocol the pages read them through
//! (`http://luxcast.localhost/<id>/<file>`, with ranges so the video and the sound can seek).

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::capture::Meta;

/// A recording's folder, only for a plain id (digits): nothing outside `recordings` is reachable.
pub fn dir_of(root: &Path, id: &str) -> Option<PathBuf> {
    (!id.is_empty() && id.len() <= 20 && id.chars().all(|c| c.is_ascii_digit())).then(|| root.join(id))
}

/// A new recording's id: unix ms (digits, sortable).
pub fn new_id() -> String {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0).to_string()
}

/// One recording in the window's list.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub created: u64,
    pub duration_ms: u64,
    pub w: u32,
    pub h: u32,
    pub source: String,
    pub thumb: bool,
    /// The project was edited (there is a project.json).
    pub edited: bool,
    /// What the folder takes on disk.
    pub bytes: u64,
}

fn read_meta(dir: &Path) -> Option<Meta> {
    std::fs::read_to_string(dir.join("meta.json")).ok().and_then(|t| serde_json::from_str(&t).ok())
}

/// Every recording, newest first.
pub fn list(root: &Path) -> Vec<Item> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(root) else {
        return out;
    };
    for e in rd.flatten() {
        let dir = e.path();
        let Some(id) = dir.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
            continue;
        };
        if dir_of(root, &id).is_none() || !dir.is_dir() {
            continue;
        }
        let Some(m) = read_meta(&dir) else { continue };
        let bytes = std::fs::read_dir(&dir).map(|rd| rd.flatten().filter_map(|f| f.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0);
        out.push(Item {
            id,
            name: m.name,
            created: m.created,
            duration_ms: m.duration_ms,
            w: m.w,
            h: m.h,
            source: m.source,
            thumb: dir.join("thumb.png").exists(),
            edited: dir.join("project.json").exists(),
            bytes,
        });
    }
    out.sort_by(|a, b| b.created.cmp(&a.created).then(b.id.cmp(&a.id)));
    out
}

pub fn meta(root: &Path, id: &str) -> Result<Meta, String> {
    let dir = dir_of(root, id).filter(|d| d.is_dir()).ok_or_else(|| crate::i18n::t("Записи нет", "No such recording").to_owned())?;
    read_meta(&dir).ok_or_else(|| crate::i18n::t("Запись не читается", "The recording cannot be read").to_owned())
}

/// A new name (in meta.json); blank or too long names are refused.
pub fn rename(root: &Path, id: &str, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(crate::i18n::t("Имя пустое или слишком длинное", "The name is empty or too long").into());
    }
    let mut m = meta(root, id)?;
    m.name = name.to_owned();
    let dir = dir_of(root, id).ok_or("no folder")?;
    write_atomic(&dir.join("meta.json"), &serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?)
}

/// Writes through a temp file, so a crash never leaves half a file.
pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| e.to_string())
}

/// The recording's folder into the Recycle Bin (exported videos stay where they are).
pub fn delete(root: &Path, id: &str) -> Result<(), String> {
    let dir = dir_of(root, id).filter(|d| d.is_dir()).ok_or_else(|| crate::i18n::t("Записи нет", "No such recording").to_owned())?;
    recycle(&dir)
}

fn recycle(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
        // a list of one path, ended by two zeros
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
        let mut op = SHFILEOPSTRUCTW {
            wFunc: FO_DELETE,
            pFrom: windows::core::PCWSTR(wide.as_ptr()),
            fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_SILENT.0 | FOF_NOERRORUI.0) as u16,
            ..Default::default()
        };
        // SAFETY: pFrom is double-zero-ended and outlives the call.
        let r = unsafe { SHFileOperationW(&mut op) };
        if r != 0 || op.fAnyOperationsAborted.as_bool() {
            return Err(format!("{} ({r})", crate::i18n::t("Не удалилось", "Not deleted")));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    std::fs::remove_dir_all(path).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- the protocol

/// The files a page may read from a recording's folder, with their type.
pub fn mime_of(name: &str) -> Option<&'static str> {
    Some(match name {
        "screen.mp4" | "camera.mp4" => "video/mp4",
        "system.wav" | "mic.wav" => "audio/wav",
        n if crate::export::voice_name_ok(n) || crate::denoise::is_clean_name(n) || crate::music::name_ok(n) => "audio/wav",
        "cursor.json" | "meta.json" | "project.json" => "application/json",
        "thumb.png" => "image/png",
        "bg.png" => "image/png",
        "bg.jpg" => "image/jpeg",
        "bg.webp" => "image/webp",
        n if n.starts_with("cursor-") && n.ends_with(".png") && n[7..n.len() - 4].chars().all(|c| c.is_ascii_digit()) && n.len() > 11 => "image/png",
        _ => return None,
    })
}

/// «bytes=a-b» / «bytes=a-» / «bytes=-n» → inclusive bounds inside `len`.
pub fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let spec = h.strip_prefix("bytes=")?;
    let (a, b) = spec.split_once('-')?;
    let (a, b) = (a.trim(), b.trim());
    if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        return (n > 0).then(|| (len.saturating_sub(n), len - 1));
    }
    let a: u64 = a.parse().ok()?;
    let b: u64 = if b.is_empty() { len - 1 } else { b.parse::<u64>().ok()?.min(len - 1) };
    (a <= b).then_some((a, b))
}

/// What the protocol answers: status, type, extra headers, body.
pub struct Answer {
    pub status: u16,
    pub mime: &'static str,
    pub range: Option<String>,
    pub body: Vec<u8>,
}

impl Answer {
    fn none() -> Answer {
        Answer { status: 404, mime: "text/plain", range: None, body: b"not found".to_vec() }
    }
}

/// `path` is the URL's path: `/<id>/<file>` or `/bg/<library picture>`. At most 8 MB per answer
/// (the video element asks again for the rest).
pub fn serve(root: &Path, backgrounds: &Path, path: &str, range: Option<&str>) -> Answer {
    let path = path.trim_matches('/');
    let Some((id, name)) = path.split_once('/') else {
        return Answer::none();
    };
    let (file, mime) = if id == "bg" {
        if !crate::backgrounds::name_ok(name) {
            return Answer::none();
        }
        (backgrounds.join(name), crate::backgrounds::mime(name))
    } else {
        let Some(mime) = mime_of(name) else {
            return Answer::none();
        };
        let Some(dir) = dir_of(root, id) else {
            return Answer::none();
        };
        (dir.join(name), mime)
    };
    let Ok(len) = std::fs::metadata(&file).map(|m| m.len()) else {
        return Answer::none();
    };
    if let Some((a, b)) = range.and_then(|r| parse_range(r, len)) {
        use std::io::{Read, Seek, SeekFrom};
        let b = b.min(a + 8 * 1024 * 1024 - 1);
        let mut buf = vec![0u8; (b - a + 1) as usize];
        let ok = std::fs::File::open(&file).and_then(|mut f| f.seek(SeekFrom::Start(a)).and_then(|_| f.read_exact(&mut buf)));
        if ok.is_err() {
            return Answer { status: 500, mime: "text/plain", range: None, body: b"read".to_vec() };
        }
        return Answer { status: 206, mime, range: Some(format!("bytes {a}-{b}/{len}")), body: buf };
    }
    match std::fs::read(&file) {
        Ok(body) => Answer { status: 200, mime, range: None, body },
        Err(_) => Answer::none(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn recording(root: &Path, id: &str, name: &str, created: u64) {
        let dir = root.join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let m = Meta { id: id.into(), name: name.into(), created, w: 640, h: 360, fps: 60, duration_ms: 2500, source: "area".into(), ..Default::default() };
        std::fs::write(dir.join("meta.json"), serde_json::to_string(&m).unwrap()).unwrap();
        std::fs::write(dir.join("screen.mp4"), b"0123456789").unwrap();
    }

    #[test]
    fn ids_stay_inside() {
        let root = Path::new("C:\\r");
        assert_eq!(dir_of(root, "1795900000000"), Some(root.join("1795900000000")));
        for bad in ["", "..", "1/2", "abc", "1\\..\\2", "123456789012345678901"] {
            assert_eq!(dir_of(root, bad), None, "{bad}");
        }
        assert!(new_id().chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn list_rename_delete() {
        let _turn = crate::testing::serial();
        let root = crate::testing::temp_dir("library");
        recording(&root, "100", "Первая", 100);
        recording(&root, "200", "Вторая", 200);
        std::fs::create_dir_all(root.join("300")).unwrap(); // no meta.json: not a recording
        std::fs::create_dir_all(root.join("junk")).unwrap();
        let l = list(&root);
        assert_eq!(l.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["200", "100"], "newest first");
        assert_eq!(l[0].bytes, 10 + std::fs::metadata(root.join("200/meta.json")).unwrap().len());
        rename(&root, "100", "  Демо  ").unwrap();
        assert_eq!(meta(&root, "100").unwrap().name, "Демо");
        assert!(rename(&root, "100", "   ").is_err());
        assert!(rename(&root, "999", "x").is_err());
        assert!(delete(&root, "..").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-", 10), Some((0, 9)));
        assert_eq!(parse_range("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(parse_range("bytes=5-99", 10), Some((5, 9)));
        assert_eq!(parse_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(parse_range("bytes=9-2", 10), None);
        assert_eq!(parse_range("items=0-1", 10), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
    }

    #[test]
    fn only_known_files_are_served() {
        let _turn = crate::testing::serial();
        let root = crate::testing::temp_dir("serve");
        recording(&root, "100", "x", 1);
        let bg = root.join("bg");
        let a = serve(&root, &bg, "/100/screen.mp4", Some("bytes=2-4"));
        assert_eq!((a.status, a.mime, a.body.as_slice(), a.range.as_deref()), (206, "video/mp4", &b"234"[..], Some("bytes 2-4/10")));
        assert_eq!(serve(&root, &bg, "/100/screen.mp4", None).status, 200);
        assert_eq!(serve(&root, &bg, "/100/meta.json", None).mime, "application/json");
        for bad in ["/100/../settings.json", "/100/secret.txt", "/../x/screen.mp4", "/100", "/bg/../x.png", "/100/cursor-.png"] {
            assert_eq!(serve(&root, &bg, bad, None).status, 404, "{bad}");
        }
        assert_eq!(mime_of("cursor-12.png"), Some("image/png"));
        assert_eq!(mime_of("cursor-x.png"), None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
