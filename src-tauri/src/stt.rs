//! Speech to text for the editor's subtitles, as the user chooses in the settings:
//!
//! - **local**: whisper.cpp on this computer. Its program (the newest `whisper-bin-x64.zip` of
//!   ggml-org/whisper.cpp on GitHub, ~9 MB) and a model (`ggml-<model>.bin` from Hugging Face) are
//!   downloaded only when the user asks, into `%LOCALAPPDATA%\LuxCast\whisper`; nothing leaves the PC.
//! - **openai**, **groq** or **custom** (any service speaking OpenAI's `/audio/transcriptions`, a
//!   local server too): the user's own key, kept by Windows (secret.rs); the recording's sound is sent
//!   there, 10 minutes a piece.
//!
//! The sound is the recording's (PC and microphone) with the narration laid on, 16 kHz mono; the lines
//! come back on the recording's time.

use std::path::{Path, PathBuf};

use serde::Serialize;

/// One line: from, to (recording seconds), what was said.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Seg {
    pub t0: f64,
    pub t1: f64,
    pub text: String,
}

/// The local models offered: name and size, for the button.
pub const MODELS: &[(&str, u64)] = &[("base", 147_951_465), ("small", 487_601_967)];
const RELEASES: &str = "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=30";
const ZIP: &str = "whisper-bin-x64.zip";
const RATE: usize = 16_000;

/// A provider's address and model (custom: the settings' ones).
pub fn endpoint(mode: &str, base: &str, model: &str) -> Option<(String, String)> {
    match mode {
        "openai" => Some(("https://api.openai.com/v1".into(), "whisper-1".into())),
        "groq" => Some(("https://api.groq.com/openai/v1".into(), "whisper-large-v3-turbo".into())),
        "custom" if !base.trim().is_empty() => Some((base.trim().trim_end_matches('/').to_owned(), if model.trim().is_empty() { "whisper-1".into() } else { model.trim().to_owned() })),
        _ => None,
    }
}

/// Where the local recognizer lives.
pub fn home() -> PathBuf {
    crate::paths::local_dir().join("whisper")
}

pub fn model_path(model: &str) -> PathBuf {
    home().join(format!("ggml-{model}.bin"))
}

/// The local program, wherever the zip put it: `whisper-cli.exe` (an old zip's `main.exe` only when there
/// is no other: in new ones it is a stub that says to use whisper-cli).
pub fn cli() -> Option<PathBuf> {
    fn walk(d: &Path, name: &str, depth: u32) -> Option<PathBuf> {
        for e in std::fs::read_dir(d).ok()?.flatten() {
            let p = e.path();
            if p.is_file() && p.file_name()?.to_string_lossy().eq_ignore_ascii_case(name) {
                return Some(p);
            }
            if p.is_dir()
                && depth < 3
                && let Some(f) = walk(&p, name, depth + 1)
            {
                return Some(f);
            }
        }
        None
    }
    let bin = home().join("bin");
    walk(&bin, "whisper-cli.exe", 0).or_else(|| walk(&bin, "main.exe", 0))
}

/// The download address of the newest `whisper-bin-x64.zip` in a GitHub releases page.
pub fn zip_url(releases_json: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(releases_json).ok()?;
    v.as_array()?.iter().flat_map(|r| r["assets"].as_array().into_iter().flatten()).find(|a| a["name"] == ZIP).and_then(|a| a["browser_download_url"].as_str()).map(str::to_owned)
}

// ---------------------------------------------------------------- the sound

/// The recording's sound (`system.wav`, `mic.wav`, and the narration `voices`: file, recording
/// second) as 16 kHz mono: mixed, low-passed under 7 kHz, every third sample.
pub fn sound_16k(dir: &Path, voices: &[(String, f64)]) -> Vec<f32> {
    let mut acc: Vec<f32> = Vec::new();
    let mut add = |s: &[i16], at: usize| {
        let frames = s.len() / 2;
        if acc.len() < at + frames {
            acc.resize(at + frames, 0.0);
        }
        for i in 0..frames {
            acc[at + i] += (f32::from(s[i * 2]) + f32::from(s[i * 2 + 1])) * 0.5 / 32768.0;
        }
    };
    for f in ["system.wav", "mic.wav"] {
        add(&crate::export::read_wav(&dir.join(f)), 0);
    }
    for (file, t0) in voices.iter().filter(|(f, _)| crate::export::voice_name_ok(f)) {
        add(&crate::export::read_wav(&dir.join(file)), (t0.max(0.0) * 48_000.0) as usize);
    }
    // a windowed-sinc low-pass (31 taps, 7 kHz at 48 kHz), then 48 → 16 kHz
    let taps: Vec<f32> = (0..31)
        .map(|i| {
            let n = i as f32 - 15.0;
            let fc = 7_000.0 / 48_000.0;
            let sinc = if n == 0.0 { 2.0 * fc } else { (2.0 * std::f32::consts::PI * fc * n).sin() / (std::f32::consts::PI * n) };
            sinc * (0.54 - 0.46 * (2.0 * std::f32::consts::PI * i as f32 / 30.0).cos())
        })
        .collect();
    let norm: f32 = taps.iter().sum();
    (0..acc.len() / 3)
        .map(|j| {
            let c = j * 3;
            let mut v = 0.0;
            for (k, t) in taps.iter().enumerate() {
                if let Some(x) = (c + k).checked_sub(15).and_then(|i| acc.get(i)) {
                    v += x * t;
                }
            }
            (v / norm).clamp(-1.0, 1.0)
        })
        .collect()
}

/// The loudness of 16 kHz mono sound every 50 ms, dBFS (−100 for silence).
pub fn levels(x: &[f32]) -> Vec<f32> {
    x.chunks(800)
        .map(|c| {
            let ms = c.iter().map(|v| v * v).sum::<f32>() / c.len().max(1) as f32;
            if ms <= 1e-10 { -100.0 } else { (10.0 * ms.log10()).max(-100.0) }
        })
        .collect()
}

/// A 16 kHz mono 16-bit WAV of `x`.
pub fn wav_16k(x: &[f32]) -> Vec<u8> {
    let data = x.len() * 2;
    let mut b = Vec::with_capacity(44 + data);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&((36 + data) as u32).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&(RATE as u32).to_le_bytes());
    b.extend_from_slice(&(RATE as u32 * 2).to_le_bytes());
    b.extend_from_slice(&2u16.to_le_bytes());
    b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&(data as u32).to_le_bytes());
    for v in x {
        b.extend_from_slice(&((v * 32767.0) as i16).to_le_bytes());
    }
    b
}

// ---------------------------------------------------------------- the answers

/// whisper.cpp's `-oj` file: its lines (offsets in ms), moved by `at` seconds.
pub fn parse_local(json: &[u8], at: f64) -> Result<Vec<Seg>, String> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| format!("whisper: {e}"))?;
    let lines = v["transcription"].as_array().ok_or("whisper: no transcription")?;
    Ok(lines
        .iter()
        .filter_map(|l| {
            let t0 = l["offsets"]["from"].as_f64()? / 1000.0 + at;
            let t1 = l["offsets"]["to"].as_f64()? / 1000.0 + at;
            let text = clean(l["text"].as_str()?);
            (!text.is_empty() && t1 > t0).then_some(Seg { t0, t1, text })
        })
        .collect())
}

/// An OpenAI-style answer (`verbose_json`: its segments; plain `json`: one line for the piece), moved by `at`.
pub fn parse_api(json: &[u8], at: f64, len: f64) -> Result<Vec<Seg>, String> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| format!("answer: {e}"))?;
    if let Some(segs) = v["segments"].as_array() {
        return Ok(segs
            .iter()
            .filter_map(|s| {
                let text = clean(s["text"].as_str()?);
                let (t0, t1) = (s["start"].as_f64()? + at, s["end"].as_f64()? + at);
                (!text.is_empty() && t1 > t0).then_some(Seg { t0, t1, text })
            })
            .collect());
    }
    let text = clean(v["text"].as_str().ok_or("answer: no text")?);
    Ok(if text.is_empty() { Vec::new() } else { vec![Seg { t0: at, t1: at + len, text }] })
}

/// A service's error said plainly (its own message when it gives one).
pub fn api_error(status: u32, body: &[u8]) -> String {
    let msg = serde_json::from_slice::<serde_json::Value>(body).ok().and_then(|v| v["error"]["message"].as_str().map(str::to_owned)).unwrap_or_default();
    match status {
        401 | 403 => format!("{} ({msg})", crate::i18n::t("Ключ не подошёл", "The key was not accepted")),
        429 => format!("{} ({msg})", crate::i18n::t("Сервис просит подождать или пополнить счёт", "The service asks to wait or to top up")),
        _ => format!("HTTP {status}: {msg}"),
    }
}

fn clean(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A multipart form: the WAV `file` and text `fields`; its body and content type.
pub fn multipart(wav: &[u8], fields: &[(&str, &str)]) -> (Vec<u8>, String) {
    let boundary = format!("luxcast{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(7));
    let mut b = Vec::new();
    for (k, v) in fields {
        b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes());
    }
    b.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes());
    b.extend_from_slice(wav);
    b.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (b, format!("multipart/form-data; boundary={boundary}"))
}

// ---------------------------------------------------------------- the work

/// Downloads what the local recognizer lacks (the program, the model `model`); `progress(stage, got, total)`.
#[cfg(windows)]
pub fn install(model: &str, progress: &dyn Fn(&str, u64, Option<u64>)) -> Result<(), String> {
    if !MODELS.iter().any(|(m, _)| *m == model) {
        return Err(format!("no model {model}"));
    }
    std::fs::create_dir_all(home()).map_err(|e| e.to_string())?;
    if cli().is_none() {
        progress("bin", 0, None);
        let page = crate::net::request("GET", RELEASES, &[("Accept", "application/vnd.github+json")], &[], 30)?;
        if page.status != 200 {
            return Err(format!("GitHub: HTTP {}", page.status));
        }
        let url = zip_url(&page.body).ok_or("GitHub: no whisper-bin-x64.zip")?;
        let zip = home().join(ZIP);
        crate::net::download(&url, &zip, &|g, t| progress("bin", g, t))?;
        let bin = home().join("bin");
        let _ = std::fs::remove_dir_all(&bin);
        std::fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
        // Windows' own tar unpacks zips
        let tar = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows")).join("System32").join("tar.exe");
        let out = hidden(std::process::Command::new(tar).arg("-xf").arg(&zip).arg("-C").arg(&bin)).output().map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&zip);
        if !out.status.success() || cli().is_none() {
            return Err(crate::i18n::t("Программа распознавания не распаковалась", "The recognizer did not unpack").into());
        }
    }
    let mp = model_path(model);
    if !mp.is_file() {
        let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{model}.bin");
        crate::net::download(&url, &mp, &|g, t| progress("model", g, t))?;
    }
    Ok(())
}

#[cfg(windows)]
fn hidden(c: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000)
}

/// Recognizes `x` (16 kHz mono) with whisper.cpp here; `progress(0 … 100)`.
#[cfg(windows)]
pub fn run_local(x: &[f32], model: &str, lang: &str, progress: &dyn Fn(u64)) -> Result<Vec<Seg>, String> {
    use std::io::BufRead;
    let cli = cli().ok_or_else(|| crate::i18n::t("Локальный распознаватель не скачан", "The local recognizer is not downloaded").to_owned())?;
    let mp = model_path(model);
    if !mp.is_file() {
        return Err(crate::i18n::t("Модель не скачана", "The model is not downloaded").into());
    }
    let work = home().join("work");
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let wav = work.join("speech.wav");
    std::fs::write(&wav, wav_16k(x)).map_err(|e| e.to_string())?;
    let out = work.join("speech");
    let _ = std::fs::remove_file(out.with_extension("json"));
    let threads = std::thread::available_parallelism().map(|n| n.get().clamp(2, 8)).unwrap_or(4);
    let mut child = hidden(
        std::process::Command::new(&cli)
            .current_dir(cli.parent().unwrap_or(&work))
            .args(["-m"])
            .arg(&mp)
            .arg("-f")
            .arg(&wav)
            .args(["-l", if lang == "ru" || lang == "en" { lang } else { "auto" }, "-oj", "-pp", "-t", &threads.to_string(), "-of"])
            .arg(&out),
    )
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::piped())
    .spawn()
    .map_err(|e| format!("whisper: {e}"))?;
    if let Some(err) = child.stderr.take() {
        for line in std::io::BufReader::new(err).lines().map_while(Result::ok) {
            if let Some(p) = line.split("progress =").nth(1).and_then(|r| r.trim().trim_end_matches('%').trim().parse::<u64>().ok()) {
                progress(p.min(100));
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let json = std::fs::read(out.with_extension("json")).map_err(|_| format!("whisper: {status}"))?;
    let _ = std::fs::remove_file(&wav);
    parse_local(&json, 0.0)
}

/// Recognizes `x` (16 kHz mono) at `base` with `model` and `key`, 10 minutes a piece; `progress(0 … 100)`.
#[cfg(windows)]
pub fn run_api(x: &[f32], base: &str, model: &str, key: &str, lang: &str, progress: &dyn Fn(u64)) -> Result<Vec<Seg>, String> {
    let piece = RATE * 600;
    let n = x.len().div_ceil(piece).max(1);
    let mut out = Vec::new();
    for (i, chunk) in x.chunks(piece).enumerate() {
        progress((i * 100 / n) as u64);
        let at = (i * piece) as f64 / RATE as f64;
        let mut fields = vec![("model", model), ("response_format", "verbose_json"), ("timestamp_granularities[]", "segment")];
        if lang == "ru" || lang == "en" {
            fields.push(("language", lang));
        }
        let (body, ctype) = multipart(&wav_16k(chunk), &fields);
        let auth = format!("Bearer {key}");
        let a = crate::net::request("POST", &format!("{base}/audio/transcriptions"), &[("Authorization", &auth), ("Content-Type", &ctype)], &body, 300)?;
        if a.status != 200 {
            return Err(api_error(a.status, &a.body));
        }
        out.extend(parse_api(&a.body, at, chunk.len() as f64 / RATE as f64)?);
    }
    progress(100);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn providers_and_answers() {
        assert_eq!(endpoint("groq", "", "").unwrap().1, "whisper-large-v3-turbo");
        assert_eq!(endpoint("custom", " http://localhost:8000/v1/ ", "").unwrap(), ("http://localhost:8000/v1".into(), "whisper-1".into()));
        assert!(endpoint("custom", "", "x").is_none() && endpoint("local", "", "").is_none());
        let local = r#"{"transcription":[{"offsets":{"from":0,"to":2340},"text":"  Привет,   мир "},{"offsets":{"from":2340,"to":2340},"text":"x"}]}"#;
        assert_eq!(parse_local(local.as_bytes(), 1.0).unwrap(), vec![Seg { t0: 1.0, t1: 3.34, text: "Привет, мир".into() }]);
        let api = br#"{"text":"a b","segments":[{"start":0.5,"end":1.5,"text":" a"},{"start":1.5,"end":2.0,"text":" b"}]}"#;
        assert_eq!(parse_api(api, 600.0, 10.0).unwrap()[1], Seg { t0: 601.5, t1: 602.0, text: "b".into() });
        assert_eq!(parse_api(r#"{"text":" всё "}"#.as_bytes(), 0.0, 4.0).unwrap(), vec![Seg { t0: 0.0, t1: 4.0, text: "всё".into() }]);
        assert!(api_error(401, br#"{"error":{"message":"Incorrect API key"}}"#).contains("Incorrect API key"));
        let page = br#"[{"assets":[]},{"assets":[{"name":"whisper-bin-Win32.zip","browser_download_url":"u1"},{"name":"whisper-bin-x64.zip","browser_download_url":"u2"}]}]"#;
        assert_eq!(zip_url(page).as_deref(), Some("u2"));
    }

    #[test]
    fn levels_every_50_ms() {
        let mut x = vec![0.0f32; 1600];
        x.extend(vec![0.5f32; 800]);
        let l = levels(&x);
        assert_eq!(l.len(), 3);
        assert_eq!(l[0], -100.0);
        assert!((l[2] - 20.0 * 0.5f32.log10()).abs() < 0.01, "{}", l[2]);
    }

    #[test]
    fn the_sound_is_16k_mono_and_the_form_is_whole() {
        let dir = std::env::temp_dir().join(format!("luxcast-stt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut w = crate::capture::audio::Wav::create(&dir.join("mic.wav"), 2, 48_000).unwrap();
        w.write(&vec![0.25; 96_000]).unwrap();
        w.finish().unwrap();
        let x = sound_16k(&dir, &[]);
        assert_eq!(x.len(), 16_000);
        assert!((x[8_000] - 0.25).abs() < 0.01, "{}", x[8_000]);
        let wav = wav_16k(&x);
        assert_eq!(wav.len(), 44 + 32_000);
        let (body, ctype) = multipart(&wav[..44], &[("model", "whisper-1")]);
        let b = String::from_utf8_lossy(&body);
        assert!(ctype.starts_with("multipart/form-data; boundary=luxcast"));
        assert!(b.contains("name=\"model\"\r\n\r\nwhisper-1") && b.contains("filename=\"speech.wav\"") && b.ends_with("--\r\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The whole way to a service, against a stand-in on this computer: the form goes out over HTTP,
    /// the answer's lines come back moved to the piece's place.
    #[cfg(windows)]
    #[test]
    fn a_service_answers_over_http() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            s.set_read_timeout(Some(std::time::Duration::from_secs(20))).unwrap();
            let mut got = Vec::new();
            let mut buf = [0u8; 65536];
            // the head, then the body by its length
            loop {
                let n = s.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
                if let Some(h) = got.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&got[..h]).to_lowercase();
                    let len: usize = head.lines().find_map(|l| l.strip_prefix("content-length:")).map(|v| v.trim().parse().unwrap()).unwrap_or(0);
                    while got.len() < h + 4 + len {
                        let n = s.read(&mut buf).unwrap();
                        got.extend_from_slice(&buf[..n]);
                    }
                    break;
                }
            }
            let body = r#"{"segments":[{"start":0.0,"end":1.0,"text":" проверка"}]}"#;
            write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            String::from_utf8_lossy(&got).into_owned()
        });
        let x = vec![0.1f32; 16_000];
        let segs = run_api(&x, &format!("http://127.0.0.1:{port}/v1"), "whisper-1", "sk-test", "ru", &|_| {}).unwrap();
        assert_eq!(segs, vec![Seg { t0: 0.0, t1: 1.0, text: "проверка".into() }]);
        let req = server.join().unwrap();
        assert!(req.starts_with("POST /v1/audio/transcriptions"), "{}", &req[..60.min(req.len())]);
        assert!(req.contains("Authorization: Bearer sk-test") && req.contains("name=\"language\"\r\n\r\nru") && req.contains("RIFF"));
    }
}
