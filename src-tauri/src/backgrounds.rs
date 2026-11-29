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
