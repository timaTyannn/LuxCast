//! Updates from GitHub (owner 2026-11-29: «кнопку, чтобы программа фиксировала обновления на GitHub, если что,
//! их скачивала с GitHub»). The same in LuxCast, LuxMorph and LuxCast:
//!
//! - check: `GET https://api.github.com/repos/timaTyannn/LuxCast/releases/latest` (no token; the release's tag
//!   `vX.Y.Z` against this build's version);
//! - download: the portable `LuxCast-<ver>-windows-x64.exe` beside the running exe (`<name>.download.exe`),
//!   checked against the SHA-256 GitHub gives for it (`digest`);
//! - install: the running exe is renamed `<name>.old.exe`, the new one takes its name (an installed copy keeps
//!   its place, shortcuts and Start entry; its «Apps» version is updated), the new exe starts with
//!   `--after-update <pid>` and waits for this one to end; leftovers go at the next start.
//!
//! Plain Windows (WinHTTP, BCrypt): no new crate.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

pub const REPO: &str = "timaTyannn/LuxCast";
const HOST: &str = "api.github.com";
const AGENT: &str = "LuxCast-updater";

/// What the settings show and «Update» installs.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Release {
    /// «0.3.3», from the tag.
    pub version: String,
    /// The release page on GitHub.
    pub page: String,
    /// The release notes (Markdown).
    pub notes: String,
    /// The portable exe: its address, size and SHA-256 (lower-case hex; empty when GitHub gives none).
    pub asset: String,
    pub size: u64,
    pub sha256: String,
}

/// «v0.3.2» or «0.3.2» → (0, 3, 2); anything after the numbers («-beta») is ignored.
pub fn parse_version(s: &str) -> Option<(u64, u64, u64)> {
    let s = s.trim().trim_start_matches(['v', 'V']);
    let core = s.split(['-', '+']).next()?;
    let mut it = core.split('.').map(|p| p.parse::<u64>().ok());
    Some((it.next()??, it.next().flatten().unwrap_or(0), it.next().flatten().unwrap_or(0)))
}

/// `latest` is a later version than `current`.
pub fn newer(latest: &str, current: &str) -> bool {
    matches!((parse_version(latest), parse_version(current)), (Some(a), Some(b)) if a > b)
}

/// The release from GitHub's answer: its version and the portable exe among its files.
pub fn from_json(v: &Value) -> Result<Release, String> {
    let tag = v.get("tag_name").and_then(Value::as_str).ok_or("no tag in the answer")?;
    let (a, b, c) = parse_version(tag).ok_or_else(|| format!("not a version: {tag}"))?;
    let version = format!("{a}.{b}.{c}");
    let want = format!("LuxCast-{version}-windows-x64.exe");
    let asset = v
        .get("assets")
        .and_then(Value::as_array)
        .and_then(|list| list.iter().find(|x| x.get("name").and_then(Value::as_str) == Some(want.as_str())))
        .ok_or_else(|| format!("{want} is not in the release"))?;
    let url = asset.get("browser_download_url").and_then(Value::as_str).unwrap_or_default();
    if !url.starts_with(&format!("https://github.com/{REPO}/releases/download/")) {
        return Err(format!("unexpected download address: {url}"));
    }
    let page = v.get("html_url").and_then(Value::as_str).filter(|p| p.starts_with(&format!("https://github.com/{REPO}/"))).unwrap_or_default();
    Ok(Release {
        version,
        page: page.to_owned(),
        notes: v.get("body").and_then(Value::as_str).unwrap_or_default().to_owned(),
        asset: url.to_owned(),
        size: asset.get("size").and_then(Value::as_u64).unwrap_or(0),
        sha256: asset.get("digest").and_then(Value::as_str).and_then(|d| d.strip_prefix("sha256:")).unwrap_or_default().to_ascii_lowercase(),
    })
}

/// The release notes in one language: the part before or after the `---` line (English first, Russian second).
pub fn notes_in(notes: &str, russian: bool) -> String {
    let mut parts = notes.splitn(2, "\n---");
    let en = parts.next().unwrap_or_default();
    let ru = parts.next().map(|r| r.trim_start_matches('-'));
    let text = if russian { ru.unwrap_or(en) } else { en };
    text.trim().to_owned()
}

/// Where the new exe goes while downloading, and where the running one steps aside.
pub fn side_paths(exe: &Path) -> (PathBuf, PathBuf) {
    let stem = exe.file_stem().and_then(|s| s.to_str()).unwrap_or("LuxCast");
    let dir = exe.parent().unwrap_or(Path::new("."));
    (dir.join(format!("{stem}.download.exe")), dir.join(format!("{stem}.old.exe")))
}

/// Leftovers of an earlier update beside the exe (best effort: the old one may still be closing).
pub fn tidy(exe: &Path) {
    let (download, old) = side_paths(exe);
    for p in [download, old] {
        if p.exists() {
            let _ = std::fs::remove_file(&p);
        }
    }
}

/// SHA-256 as lower-case hex.
#[cfg(windows)]
pub fn sha256(bytes: &[u8]) -> String {
    use windows::Win32::Security::Cryptography::{BCRYPT_SHA256_ALG_HANDLE, BCryptHash};
    let mut out = [0u8; 32];
    // SAFETY: the system's SHA-256 pseudo handle; input and output are local slices of the right sizes.
    let st = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut out) };
    if st.is_err() {
        return String::new();
    }
    out.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(not(windows))]
pub fn sha256(_bytes: &[u8]) -> String {
    String::new()
}

/// An HTTPS GET through WinHTTP (system proxy, redirects followed); `on_chunk` gets each piece and the total
/// length when the server says it.
#[cfg(windows)]
fn get(url: &str, accept: &str, mut on_chunk: impl FnMut(&[u8], u64)) -> Result<(), String> {
    use windows::Win32::Networking::WinHttp::*;
    use windows::core::{HSTRING, PCWSTR};
    let rest = url.strip_prefix("https://").ok_or("only https")?;
    let (host, path) = rest.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let (agent, host_w, path_w, verb) = (HSTRING::from(AGENT), HSTRING::from(host), HSTRING::from(path.as_str()), HSTRING::from("GET"));
    let headers: Vec<u16> = format!("Accept: {accept}\r\nX-GitHub-Api-Version: 2022-11-28\r\n").encode_utf16().collect();
    // SAFETY: WinHTTP handles opened here and closed on every way out; buffers are local.
    unsafe {
        let session = WinHttpOpen(&agent, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0);
        if session.is_null() {
            return Err(windows::core::Error::from_thread().message());
        }
        let _ = WinHttpSetTimeouts(session, 10_000, 10_000, 30_000, 30_000);
        let close = |h: *mut core::ffi::c_void| {
            if !h.is_null() {
                let _ = WinHttpCloseHandle(h);
            }
        };
        let connect = WinHttpConnect(session, &host_w, INTERNET_DEFAULT_HTTPS_PORT, 0);
        let request = if connect.is_null() { std::ptr::null_mut() } else { WinHttpOpenRequest(connect, &verb, &path_w, PCWSTR::null(), PCWSTR::null(), std::ptr::null(), WINHTTP_FLAG_SECURE) };
        let result = (|| -> Result<(), String> {
            if request.is_null() {
                return Err(windows::core::Error::from_thread().message());
            }
            WinHttpSendRequest(request, Some(&headers), None, 0, 0, 0).map_err(|e| e.message())?;
            WinHttpReceiveResponse(request, std::ptr::null_mut()).map_err(|e| e.message())?;
            let number = |what: u32| -> u64 {
                let mut v = 0u32;
                let mut len = size_of::<u32>() as u32;
                let ok = WinHttpQueryHeaders(request, what | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(), Some((&mut v as *mut u32).cast()), &mut len, std::ptr::null_mut()).is_ok();
                if ok { u64::from(v) } else { 0 }
            };
            let status = number(WINHTTP_QUERY_STATUS_CODE);
            if status != 200 {
                return Err(format!("HTTP {status}"));
            }
            let total = number(WINHTTP_QUERY_CONTENT_LENGTH);
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let mut got = 0u32;
                WinHttpReadData(request, buf.as_mut_ptr().cast(), buf.len() as u32, &mut got).map_err(|e| e.message())?;
                if got == 0 {
                    return Ok(());
                }
                on_chunk(&buf[..got as usize], total);
            }
        })();
        close(request);
        close(connect);
        close(session);
        result
    }
}

#[cfg(not(windows))]
fn get(_url: &str, _accept: &str, _on_chunk: impl FnMut(&[u8], u64)) -> Result<(), String> {
    Err("Windows only".into())
}

/// The latest release on GitHub.
pub fn latest() -> Result<Release, String> {
    let mut body = Vec::new();
    get(&format!("https://{HOST}/repos/{REPO}/releases/latest"), "application/vnd.github+json", |chunk, _| body.extend_from_slice(chunk))?;
    let v: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
    from_json(&v)
}

/// Downloads the release's exe to `to`, `progress(got, total)` on the way, and checks its SHA-256.
pub fn download(release: &Release, to: &Path, mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    let mut bytes: Vec<u8> = Vec::with_capacity(release.size as usize);
    get(&release.asset, "application/octet-stream", |chunk, total| {
        bytes.extend_from_slice(chunk);
        progress(bytes.len() as u64, if total > 0 { total } else { release.size });
    })?;
    if release.size > 0 && bytes.len() as u64 != release.size {
        return Err(format!("{} of {} bytes", bytes.len(), release.size));
    }
    if !release.sha256.is_empty() && sha256(&bytes) != release.sha256 {
        return Err("the file's SHA-256 does not match GitHub's".into());
    }
    if bytes.get(..2) != Some(b"MZ") {
        return Err("not a program".into());
    }
    std::fs::write(to, &bytes).map_err(|e| e.to_string())
}

/// The new exe takes the running one's place: this one steps aside as `<name>.old.exe` (Windows lets a running
/// exe be renamed, not replaced). Undone if the second step fails.
pub fn swap(exe: &Path, downloaded: &Path) -> Result<(), String> {
    let (_, old) = side_paths(exe);
    if old.exists() {
        std::fs::remove_file(&old).map_err(|e| e.to_string())?;
    }
    std::fs::rename(exe, &old).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::rename(downloaded, exe) {
        let _ = std::fs::rename(&old, exe);
        return Err(e.to_string());
    }
    Ok(())
}

/// The installed copy's «Apps» entry shows the new version (only when this exe is the installed one).
#[cfg(windows)]
pub fn mark_installed_version(exe: &Path, version: &str) {
    use windows::Win32::System::Registry::{HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_SZ, RRF_RT_REG_SZ, RegCloseKey, RegGetValueW, RegOpenKeyExW, RegSetValueExW};
    use windows::core::{HSTRING, w};
    let Some(dir) = exe.parent() else { return };
    // SAFETY: our own key under HKCU, opened and closed here; buffers are local.
    unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LuxCast"), None, KEY_READ | KEY_SET_VALUE, &mut key).is_err() {
            return;
        }
        let mut buf = [0u16; 1024];
        let mut len = (buf.len() * 2) as u32;
        let read = RegGetValueW(key, None, w!("InstallLocation"), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len));
        let place = String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]);
        if read.is_ok() && Path::new(place.trim_matches('"')) == dir {
            let v = HSTRING::from(version);
            let data = std::slice::from_raw_parts(v.as_ptr().cast::<u8>(), (v.len() + 1) * 2);
            let _ = RegSetValueExW(key, w!("DisplayVersion"), None, REG_SZ, Some(data));
        }
        let _ = RegCloseKey(key);
    }
}

#[cfg(not(windows))]
pub fn mark_installed_version(_exe: &Path, _version: &str) {}

/// Started with `--after-update <pid>`: waits (up to 15 s) for the copy that updated it to end, so it can
/// take the single-instance lock.
pub fn wait_for_previous(args: &[String]) {
    let Some(pid) = args.iter().position(|a| a == "--after-update").and_then(|i| args.get(i + 1)).and_then(|p| p.parse::<u32>().ok()) else { return };
    #[cfg(windows)]
    // SAFETY: a process handle with the right to wait on it, closed here.
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject};
        if let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let _ = WaitForSingleObject(h, 15_000);
            let _ = CloseHandle(h);
        }
    }
    #[cfg(not(windows))]
    let _ = pid;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Value {
        serde_json::json!({
            "tag_name": "v0.3.3",
            "html_url": "https://github.com/timaTyannn/LuxCast/releases/tag/v0.3.3",
            "body": "**What's new**\n\n- English line.\n\n---\n\n**Что нового**\n\n- Русская строка.",
            "assets": [
                {"name": "LuxCast_0.3.3_x64-setup.exe", "size": 10, "browser_download_url": "https://github.com/timaTyannn/LuxCast/releases/download/v0.3.3/LuxCast_0.3.3_x64-setup.exe", "digest": "sha256:aa"},
                {"name": "LuxCast-0.3.3-windows-x64.exe", "size": 4220416, "browser_download_url": "https://github.com/timaTyannn/LuxCast/releases/download/v0.3.3/LuxCast-0.3.3-windows-x64.exe", "digest": "sha256:5763A8CE"}
            ]
        })
    }

    #[test]
    fn versions() {
        assert_eq!(parse_version("v0.3.2"), Some((0, 3, 2)));
        assert_eq!(parse_version("1.2"), Some((1, 2, 0)));
        assert_eq!(parse_version("v2.0.0-beta.1"), Some((2, 0, 0)));
        assert_eq!(parse_version("latest"), None);
        assert!(newer("v0.3.3", "0.3.2") && newer("0.10.0", "0.9.9") && newer("1.0.0", "0.99.99"));
        assert!(!newer("v0.3.2", "0.3.2") && !newer("0.3.1", "0.3.2") && !newer("nope", "0.3.2"));
    }

    #[test]
    fn the_portable_exe_is_picked() {
        let r = from_json(&sample()).unwrap();
        assert_eq!(r.version, "0.3.3");
        assert!(r.asset.ends_with("/LuxCast-0.3.3-windows-x64.exe"));
        assert_eq!((r.size, r.sha256.as_str()), (4220416, "5763a8ce"), "the digest, lower case, without «sha256:»");
        assert!(r.page.ends_with("/tag/v0.3.3"));
        // a download address outside this repository is refused
        let mut bad = sample();
        bad["assets"][1]["browser_download_url"] = "https://example.com/LuxCast-0.3.3-windows-x64.exe".into();
        assert!(from_json(&bad).is_err());
        // no portable exe in the release
        let mut none = sample();
        none["assets"] = serde_json::json!([]);
        assert!(from_json(&none).is_err());
    }

    #[test]
    fn notes_by_language() {
        let body = sample()["body"].as_str().unwrap().to_owned();
        assert_eq!(notes_in(&body, false), "**What's new**\n\n- English line.");
        assert_eq!(notes_in(&body, true), "**Что нового**\n\n- Русская строка.");
        assert_eq!(notes_in("only english", true), "only english");
    }

    #[cfg(windows)]
    #[test]
    fn sha256_is_the_usual_one() {
        assert_eq!(sha256(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn the_new_exe_takes_the_old_ones_place() {
        let dir = std::env::temp_dir().join(format!("luxcast-swap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("LuxCast.exe");
        std::fs::write(&exe, b"old").unwrap();
        let (download, old) = side_paths(&exe);
        assert_eq!((download.file_name().unwrap(), old.file_name().unwrap()), ("LuxCast.download.exe".as_ref(), "LuxCast.old.exe".as_ref()));
        std::fs::write(&download, b"new").unwrap();
        swap(&exe, &download).unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"new");
        assert_eq!(std::fs::read(&old).unwrap(), b"old");
        assert!(!download.exists());
        // the next start tidies up
        tidy(&exe);
        assert!(!old.exists() && exe.exists());
        // a failed second step puts the old one back
        let missing = dir.join("nothing.exe");
        assert!(swap(&exe, &missing).is_err());
        assert_eq!(std::fs::read(&exe).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn waiting_needs_a_pid() {
        // nothing to wait for: returns at once
        wait_for_previous(&["LuxCast.exe".into()]);
        wait_for_previous(&["LuxCast.exe".into(), "--after-update".into(), "x".into()]);
    }

    /// Live: the real latest release and its exe (network). `cargo test -- --ignored update_live`
    #[test]
    #[ignore]
    fn update_live() {
        let r = latest().expect("GitHub answers");
        assert!(parse_version(&r.version).is_some() && !r.sha256.is_empty(), "{r:?}");
        let to = std::env::temp_dir().join("luxcast-update-live.exe");
        let mut last = (0, 0);
        download(&r, &to, |got, total| last = (got, total)).expect("downloads and matches its SHA-256");
        assert_eq!(last.0, r.size);
        assert_eq!(std::fs::metadata(&to).unwrap().len(), r.size);
        let _ = std::fs::remove_file(&to);
    }
}
