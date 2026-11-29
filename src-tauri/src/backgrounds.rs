//! The editor's own background pictures: the last ones the person added (`backgrounds\bg-<ms>.<ext>`),
//! shared by every recording. A recording's project names the one it uses.

use std::path::Path;

/// How many own pictures are kept.
pub const KEEP: usize = 8;

/// A library name: «bg-<digits>.png|jpg|webp».
pub fn name_ok(n: &str) -> bool {
    let Some(rest) = n.strip_prefix("bg-") else {
        return false;
    };
    let Some((num, ext)) = rest.split_once('.') else {
        return false;
    };
    !num.is_empty() && num.len() <= 20 && num.chars().all(|c| c.is_ascii_digit()) && matches!(ext, "png" | "jpg" | "webp")
}

pub fn mime(n: &str) -> &'static str {
    match n.rsplit('.').next() {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    }
}

/// The library, newest first.
pub fn list(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir).map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str().map(str::to_owned)).filter(|n| name_ok(n)).collect()).unwrap_or_default();
    // newest first by the number (the names differ in length only past the year 2286)
    v.sort_by(|a, b| b.len().cmp(&a.len()).then(b.cmp(a)));
    v
}

/// A picked picture joins the library (the oldest past [`KEEP`] go); its library name.
pub fn add(dir: &Path, picked: &Path) -> Result<String, String> {
    let ext = picked.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    let ext = match ext.as_str() {
        "png" => "png",
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        _ => {
            return Err(crate::i18n::t("Нужна картинка PNG, JPG или WEBP", "A PNG, JPG or WEBP picture is needed").into());
        }
    };
    let size = std::fs::metadata(picked).map(|m| m.len()).map_err(|_| crate::i18n::t("Картинки нет", "The picture is gone").to_owned())?;
    if size > 40 * 1024 * 1024 {
        return Err(crate::i18n::t("Картинка больше 40 МБ", "The picture is over 40 MB").into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let name = format!("bg-{stamp}.{ext}");
    std::fs::copy(picked, dir.join(&name)).map_err(|e| e.to_string())?;
    for old in list(dir).into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(name)
}

/// The picture's kind from its first bytes: `jpg`, `png`, `webp`, or None.
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("png")
    } else if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// The desktop's wallpaper now: the file Windows names, else the copy it keeps of it
/// (`%APPDATA%\Microsoft\Windows\Themes\TranscodedWallpaper`, a slideshow's or Spotlight's too).
pub fn desktop_wallpaper() -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW};
        let mut buf = [0u16; 1024];
        // SAFETY: our buffer and its length in characters.
        let ok = unsafe { SystemParametersInfoW(SPI_GETDESKWALLPAPER, buf.len() as u32, Some(buf.as_mut_ptr().cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) }.is_ok();
        if ok {
            let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let p = std::path::PathBuf::from(String::from_utf16_lossy(&buf[..n]));
            if n > 0 && p.is_file() {
                return Some(p);
            }
        }
        let copy = std::path::PathBuf::from(std::env::var_os("APPDATA")?).join("Microsoft").join("Windows").join("Themes").join("TranscodedWallpaper");
        copy.is_file().then_some(copy)
    }
    #[cfg(not(windows))]
    None
}

/// The desktop's wallpaper into the library; its library name.
pub fn add_desktop(dir: &Path) -> Result<String, String> {
    let src = desktop_wallpaper().ok_or_else(|| crate::i18n::t("Обои рабочего стола не нашлись", "The desktop wallpaper was not found").to_owned())?;
    let bytes = std::fs::read(&src).map_err(|e| e.to_string())?;
    let ext = sniff(&bytes)
        .ok_or_else(|| crate::i18n::t("Обои в формате, который не читается (нужен JPG, PNG или WEBP)", "The wallpaper is in a format that cannot be read (JPG, PNG or WEBP needed)").to_owned())?;
    // the same wallpaper again: its copy in the library
    for name in list(dir) {
        if std::fs::metadata(dir.join(&name)).is_ok_and(|m| m.len() == bytes.len() as u64) && std::fs::read(dir.join(&name)).is_ok_and(|b| b == bytes) {
            return Ok(name);
        }
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let name = format!("bg-{stamp}.{ext}");
    std::fs::write(dir.join(&name), &bytes).map_err(|e| e.to_string())?;
    for old in list(dir).into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_names() {
        assert!(name_ok("bg-1795800000123.png"));
        assert!(name_ok("bg-1.jpg"));
        for bad in ["bg-1.exe", "bg-.png", "../bg-1.png", "bg-1a.png", "bg-1.png/x"] {
            assert!(!name_ok(bad), "{bad}");
        }
        assert_eq!((mime("bg-1.png"), mime("bg-1.webp"), mime("bg-1.jpg")), ("image/png", "image/webp", "image/jpeg"));
    }

    #[test]
    fn pictures_are_known_by_their_bytes() {
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
        assert_eq!(sniff(b"\x89PNG\r\n"), Some("png"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(sniff(b"BM\0\0"), None);
        // read-only: where the wallpaper is (none on a server without a desktop)
        let _ = desktop_wallpaper();
    }

    #[test]
    fn the_library_keeps_the_newest() {
        let _turn = crate::testing::serial();
        let dir = crate::testing::temp_dir("bglib");
        let src = dir.join("pic.JPEG");
        std::fs::write(&src, b"jpeg").unwrap();
        assert!(add(&dir.join("lib"), &dir.join("pic.gif")).is_err());
        let mut names = Vec::new();
        for _ in 0..(KEEP + 2) {
            names.push(add(&dir.join("lib"), &src).unwrap());
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let kept = list(&dir.join("lib"));
        assert_eq!(kept.len(), KEEP);
        assert_eq!(kept[0], *names.last().unwrap(), "newest first");
        assert!(kept[0].ends_with(".jpg"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
