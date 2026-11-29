//! HTTPS through Windows' own WinHTTP (the system's proxy and certificates; no library to carry): a
//! request with a body and headers, the answer's status and bytes, or a download into a file with its
//! progress. LuxCast uses it for speech-to-text only, at the user's own asking (stt.rs).

use std::path::Path;

/// An answer: the status and the body.
pub struct Answer {
    pub status: u32,
    pub body: Vec<u8>,
}

/// `https://host[:port]/path?query` → (host, port, path). Only HTTPS, and `http://localhost` for a
/// recognizer the user runs on their own computer.
pub fn split_url(url: &str) -> Result<(String, u16, String, bool), String> {
    let (secure, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(format!("not an address: {url}"));
    };
    let (hostport, path) = rest.split_once('/').map_or((rest, "/".to_owned()), |(h, p)| (h, format!("/{p}")));
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) if !h.contains(']') || h.ends_with(']') => (h.to_owned(), p.parse::<u16>().map_err(|_| format!("bad port in {url}"))?),
        _ => (hostport.to_owned(), if secure { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err(format!("no host in {url}"));
    }
    let local = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    if !secure && !local {
        return Err(crate::i18n::t("Только https (или http://localhost)", "Only https (or http://localhost)").into());
    }
    Ok((host, port, path, secure))
}

#[cfg(windows)]
mod imp {
    use std::io::Write;

    use windows::Win32::Networking::WinHttp::*;
    use windows::core::{HSTRING, PCWSTR, w};

    use super::{Answer, Path, split_url};

    /// A WinHTTP handle closed when dropped.
    struct H(*mut core::ffi::c_void);
    impl Drop for H {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: our own handle, closed once.
                let _ = unsafe { WinHttpCloseHandle(self.0) };
            }
        }
    }

    fn open(method: &str, url: &str, timeout_s: i32) -> Result<(H, H, H), String> {
        let (host, port, path, secure) = split_url(url)?;
        // SAFETY: WinHTTP calls with live strings; each handle is checked and kept until dropped.
        unsafe {
            // a recognizer on this computer is reached directly, never through a proxy
            let local = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
            let access = if local { WINHTTP_ACCESS_TYPE_NO_PROXY } else { WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY };
            let session = H(WinHttpOpen(w!("LuxCast"), access, PCWSTR::null(), PCWSTR::null(), 0));
            if session.0.is_null() {
                return Err(format!("network: {}", windows::core::Error::from_thread()));
            }
            let ms = timeout_s * 1000;
            let _ = WinHttpSetTimeouts(session.0, ms, ms, ms, ms);
            let connect = H(WinHttpConnect(session.0, &HSTRING::from(host.as_str()), port, 0));
            if connect.0.is_null() {
                return Err(format!("network: {}", windows::core::Error::from_thread()));
            }
            let flags = if secure { WINHTTP_FLAG_SECURE } else { WINHTTP_OPEN_REQUEST_FLAGS(0) };
            let request = H(WinHttpOpenRequest(connect.0, &HSTRING::from(method), &HSTRING::from(path.as_str()), PCWSTR::null(), PCWSTR::null(), std::ptr::null(), flags));
            if request.0.is_null() {
                return Err(format!("network: {}", windows::core::Error::from_thread()));
            }
            Ok((session, connect, request))
        }
    }

    fn status(req: &H) -> u32 {
        let mut code = 0u32;
        let mut len = 4u32;
        // SAFETY: a number into a local, its size given.
        let _ = unsafe { WinHttpQueryHeaders(req.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(), Some((&mut code as *mut u32).cast()), &mut len, std::ptr::null_mut()) };
        code
    }

    fn length(req: &H) -> Option<u64> {
        let mut n = 0u64;
        let mut len = 8u32;
        // SAFETY: as above.
        unsafe { WinHttpQueryHeaders(req.0, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER64, PCWSTR::null(), Some((&mut n as *mut u64).cast()), &mut len, std::ptr::null_mut()) }
            .ok()
            .map(|_| n)
    }

    /// Reads the body in pieces, each handed to `sink` with the bytes so far.
    fn read(req: &H, mut sink: impl FnMut(&[u8], u64) -> Result<(), String>) -> Result<(), String> {
        let mut got = 0u64;
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let mut n = 0u32;
            // SAFETY: reads into our buffer within its length.
            unsafe { WinHttpReadData(req.0, buf.as_mut_ptr().cast(), buf.len() as u32, &mut n) }.map_err(|e| format!("network: {e}"))?;
            if n == 0 {
                return Ok(());
            }
            got += u64::from(n);
            sink(&buf[..n as usize], got)?;
        }
    }

    fn send(req: &H, headers: &[(&str, &str)], body: &[u8]) -> Result<(), String> {
        let head: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
        let wide: Vec<u16> = head.encode_utf16().collect();
        // SAFETY: the headers and the body outlive the call; lengths are theirs.
        unsafe {
            WinHttpSendRequest(req.0, if wide.is_empty() { None } else { Some(&wide) }, if body.is_empty() { None } else { Some(body.as_ptr().cast()) }, body.len() as u32, body.len() as u32, 0)
                .map_err(|e| format!("network: {e}"))?;
            WinHttpReceiveResponse(req.0, std::ptr::null_mut()).map_err(|e| format!("network: {e}"))
        }
    }

    /// `method` `url` with `headers` and `body`: the status and the answer.
    pub fn request(method: &str, url: &str, headers: &[(&str, &str)], body: &[u8], timeout_s: i32) -> Result<Answer, String> {
        let (_s, _c, req) = open(method, url, timeout_s)?;
        send(&req, headers, body)?;
        let code = status(&req);
        let mut out = Vec::new();
        read(&req, |b, _| {
            out.extend_from_slice(b);
            Ok(())
        })?;
        Ok(Answer { status: code, body: out })
    }

    /// Downloads `url` into `path` (a `.part` file renamed when whole), telling `progress(got, total)`.
    pub fn download(url: &str, path: &Path, progress: &dyn Fn(u64, Option<u64>)) -> Result<(), String> {
        let (_s, _c, req) = open("GET", url, 60)?;
        send(&req, &[], &[])?;
        let code = status(&req);
        if code != 200 {
            return Err(format!("download: HTTP {code}"));
        }
        let total = length(&req);
        let part = path.with_extension("part");
        let mut f = std::io::BufWriter::new(std::fs::File::create(&part).map_err(|e| e.to_string())?);
        let mut last = 0u64;
        read(&req, |b, got| {
            f.write_all(b).map_err(|e| e.to_string())?;
            if got - last > 512 * 1024 {
                last = got;
                progress(got, total);
            }
            Ok(())
        })?;
        f.flush().map_err(|e| e.to_string())?;
        drop(f);
        if let Some(t) = total
            && std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) != t
        {
            let _ = std::fs::remove_file(&part);
            return Err(crate::i18n::t("Файл скачался не целиком", "The file came in part only").into());
        }
        std::fs::rename(&part, path).map_err(|e| e.to_string())?;
        progress(total.unwrap_or(last), total);
        Ok(())
    }
}

#[cfg(windows)]
pub use imp::{download, request};

#[cfg(test)]
mod tests {
    use super::split_url;

    #[test]
    fn addresses_are_split_and_only_https_goes_out() {
        assert_eq!(split_url("https://api.openai.com/v1/audio/transcriptions").unwrap(), ("api.openai.com".into(), 443, "/v1/audio/transcriptions".into(), true));
        assert_eq!(split_url("http://localhost:8000/v1").unwrap(), ("localhost".into(), 8000, "/v1".into(), false));
        assert_eq!(split_url("https://example.com").unwrap().2, "/");
        assert!(split_url("http://example.com/x").is_err());
        assert!(split_url("ftp://x").is_err());
    }

    /// Read-only: GitHub's list of whisper.cpp releases (a JSON page, nothing downloaded or run).
    #[test]
    #[ignore = "goes to api.github.com"]
    fn github_answers() {
        let a = super::request("GET", "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=1", &[("Accept", "application/vnd.github+json")], &[], 30).unwrap();
        assert_eq!(a.status, 200);
        assert!(a.body.starts_with(b"["));
    }
}
