//! The editor's export, the shell's half. The page draws every frame (the same drawing as the
//! preview) and encodes it with WebCodecs on the video card; here:
//! - MP4: the encoded H.264 goes into an MP4 as it is, and the sound is mixed from the recording's
//!   WAVs (the kept pieces, each track's volume) and encoded to AAC (Media Foundation);
//! - GIF: the drawn frames come as RGBA, get a palette each and go into the GIF on a thread.
//!
//! The file lands in the export folder under the project's name («name (2).mp4» when it is taken).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, Sender, channel};

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
pub struct Opts {
    /// `mp4` | `gif`
    pub format: String,
    pub w: u32,
    pub h: u32,
    pub fps: u32,
    pub name: String,
    /// The pieces kept, recording seconds, in order: [start, end] or [start, end, speed].
    pub kept: Vec<Vec<f64>>,
    pub system: f32,
    pub mic: f32,
    /// The narration recorded in the editor: clips placed on the video's time, and their volume.
    #[serde(default)]
    pub voices: Vec<VoiceClip>,
    #[serde(default = "one")]
    pub voice: f32,
    /// The sound evened out to −14 LUFS (loudness.rs).
    #[serde(default)]
    pub loudness: bool,
    /// The microphone and the narration from their cleaned files (denoise.rs), where they are.
    #[serde(default)]
    pub clean: bool,
    /// Subtitles (SubRip text) to write beside the video, `<name>.srt`.
    #[serde(default)]
    pub srt: Option<String>,
    /// The title cards' seconds before and after the recording: silence there.
    #[serde(default)]
    pub lead: f64,
    #[serde(default)]
    pub trail: f64,
    /// GIF: play again and again.
    #[serde(default = "yes")]
    pub r#loop: bool,
    /// Music under the whole video (music.rs).
    #[serde(default)]
    pub music: Option<crate::music::MusicOpts>,
}

fn yes() -> bool {
    true
}

fn one() -> f32 {
    1.0
}

/// A narration clip: `voice-<n>.wav` in the recording's folder, starting at `at` seconds of the video.
#[derive(Clone, Debug, Deserialize)]
pub struct VoiceClip {
    pub file: String,
    pub at: f64,
}

/// A narration file's name as the editor makes them (nothing else is read).
pub fn voice_name_ok(name: &str) -> bool {
    name.strip_prefix("voice-").and_then(|r| r.strip_suffix(".wav")).is_some_and(|d| !d.is_empty() && d.len() <= 20 && d.chars().all(|c| c.is_ascii_digit()))
}

impl Opts {
    /// The pieces as (start, end, speed); a speed outside 0.05 … 16 is 1.
    pub fn pieces(&self) -> Vec<(f64, f64, f64)> {
        self.kept.iter().filter(|v| v.len() >= 2).map(|v| (v[0], v[1], v.get(2).copied().filter(|r| (0.05..=16.0).contains(r)).unwrap_or(1.0))).collect()
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Started {
    pub job: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Done {
    pub path: String,
    pub bytes: u64,
}

enum Kind {
    Mp4 {
        #[cfg(windows)]
        writer: Option<crate::capture::mf::Writer>,
        frames: u64,
        /// The mixed sound (made with the first frame) and how much of it is in the file (samples).
        pcm: Vec<i16>,
        pcm_at: usize,
    },
    Gif {
        tx: Option<Sender<Vec<u8>>>,
        done: Option<std::thread::JoinHandle<Result<(), String>>>,
    },
}

struct Job {
    dir: PathBuf,
    out: PathBuf,
    opts: Opts,
    kind: Kind,
}

static JOBS: Mutex<Option<HashMap<String, Job>>> = Mutex::new(None);

fn with_job<T>(job: &str, f: impl FnOnce(&mut Job) -> Result<T, String>) -> Result<T, String> {
    let mut g = JOBS.lock().map_err(|_| "busy")?;
    let jobs = g.get_or_insert_with(HashMap::new);
    let j = jobs.get_mut(job).ok_or_else(|| crate::i18n::t("Экспорт уже закончился", "The export is over").to_owned())?;
    f(j)
}

fn take_job(job: &str) -> Option<Job> {
    JOBS.lock().ok()?.get_or_insert_with(HashMap::new).remove(job)
}

/// A file name without what Windows forbids, at most 120 characters.
pub fn clean_name(name: &str) -> String {
    let s: String = name.chars().filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).collect();
    let s = s.trim().trim_end_matches('.').trim();
    s.chars().take(120).collect()
}

/// `dir\name.ext`, or «name (2).ext» and on when it is taken.
pub fn free_path(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let base = clean_name(name);
    let base = if base.is_empty() { "LuxCast".to_owned() } else { base };
    let mut p = dir.join(format!("{base}.{ext}"));
    let mut i = 2;
    while p.exists() {
        p = dir.join(format!("{base} ({i}).{ext}"));
        i += 1;
    }
    p
}

/// Starts an export of recording `rec_dir` into `out_dir`.
pub fn begin(rec_dir: &Path, out_dir: &Path, opts: Opts) -> Result<Started, String> {
    if !rec_dir.join("meta.json").exists() {
        return Err(crate::i18n::t("Записи нет", "No such recording").into());
    }
    if opts.w < 16 || opts.h < 16 || opts.w > 7680 || opts.h > 7680 || opts.fps == 0 || opts.fps > 120 {
        return Err("export size".into());
    }
    std::fs::create_dir_all(out_dir).map_err(|e| format!("{}: {e}", crate::i18n::t("Папка недоступна", "The folder is not available")))?;
    let gif = opts.format == "gif";
    let out = free_path(out_dir, &opts.name, if gif { "gif" } else { "mp4" });
    // the name is held at once (an empty file), so two exports never pick the same one
    std::fs::write(&out, b"").map_err(|e| e.to_string())?;
    let kind = if gif {
        let (tx, rx) = channel::<Vec<u8>>();
        let (path, o) = (out.clone(), opts.clone());
        let done = std::thread::Builder::new().name("luxcast-gif".into()).spawn(move || gif_writer(&path, &o, rx)).map_err(|e| e.to_string())?;
        Kind::Gif { tx: Some(tx), done: Some(done) }
    } else {
        Kind::Mp4 {
            #[cfg(windows)]
            writer: None,
            frames: 0,
            pcm: Vec::new(),
            pcm_at: 0,
        }
    };
    let job = crate::library::new_id();
    let mut g = JOBS.lock().map_err(|_| "busy")?;
    g.get_or_insert_with(HashMap::new).insert(job.clone(), Job { dir: rec_dir.to_path_buf(), out: out.clone(), opts, kind });
    Ok(Started { job, path: out.to_string_lossy().into_owned() })
}

/// The SPS and PPS of an Annex B key frame, as MP4's sequence header wants them (start codes kept).
pub fn parameter_sets(annexb: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for nal in nal_units(annexb) {
        if let Some(&h) = nal.first()
            && matches!(h & 0x1f, 7 | 8)
        {
            out.extend_from_slice(&[0, 0, 0, 1]);
            out.extend_from_slice(nal);
        }
    }
    out
}

/// Annex B with every start code four bytes long (Media Foundation's MP4 writer turns them into
/// lengths and reads three-byte ones wrong), the access unit delimiters left out.
pub fn four_byte_starts(annexb: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(annexb.len() + 16);
    for nal in nal_units(annexb) {
        if nal.is_empty() || nal[0] & 0x1f == 9 {
            continue;
        }
        out.extend_from_slice(&[0, 0, 0, 1]);
        out.extend_from_slice(nal);
    }
    out
}

/// The NAL units of an Annex B stream (without their start codes).
pub fn nal_units(b: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= b.len() {
        if b[i] == 0 && b[i + 1] == 0 && b[i + 2] == 1 {
            starts.push(i + 3);
            i += 3;
        } else {
            i += 1;
        }
    }
    let mut out = Vec::new();
    for (k, &s) in starts.iter().enumerate() {
        let mut e = starts.get(k + 1).map_or(b.len(), |&n| n - 3);
        // a four-byte start code's leading zero belongs to it, not to this unit
        while e > s && b[e - 1] == 0 && k + 1 < starts.len() {
            e -= 1;
        }
        out.push(&b[s..e]);
    }
    out
}

/// The sound's samples (stereo, so two a frame) in `ms` milliseconds.
fn samples_in_ms(ms: i64) -> usize {
    (ms.max(0) as usize * crate::capture::audio::RATE as usize / 1000) * 2
}

/// Writes the sound up to `upto` samples, a tenth of a second a piece, each at its own time.
#[cfg(windows)]
fn write_sound(w: &crate::capture::mf::Writer, pcm: &[i16], at: &mut usize, upto: usize) -> Result<(), String> {
    let piece = samples_in_ms(100);
    let rate = i64::from(crate::capture::audio::RATE);
    while *at < upto.min(pcm.len()) {
        let end = (*at + piece).min(pcm.len());
        let t = (*at / 2) as i64 * 10_000_000 / rate;
        let d = ((end - *at) / 2) as i64 * 10_000_000 / rate;
        w.audio_sample(&pcm[*at..end], t, d)?;
        *at = end;
    }
    Ok(())
}

/// One encoded frame (Annex B) at `ts_us` of the video. The sound goes in alongside, half a second
/// ahead (the MP4 writer waits for a stream that falls behind).
pub fn chunk(job: &str, bytes: &[u8], ts_us: i64, key: bool) -> Result<(), String> {
    with_job(job, |j| match &mut j.kind {
        #[cfg(windows)]
        Kind::Mp4 { writer, frames, pcm, pcm_at } => {
            if writer.is_none() {
                *pcm = sound(&j.dir, &j.opts);
                let w = crate::capture::mf::Writer::export(&j.out, j.opts.w, j.opts.h, j.opts.fps, Some(crate::capture::audio::RATE), Some(&parameter_sets(bytes)))?;
                *writer = Some(w);
            }
            let w = writer.as_ref().ok_or("no writer")?;
            let dur = 10_000_000 / i64::from(j.opts.fps);
            w.video_sample(&four_byte_starts(bytes), ts_us * 10, dur, key)?;
            write_sound(w, pcm, pcm_at, samples_in_ms(ts_us / 1000 + 500))?;
            *frames += 1;
            Ok(())
        }
        #[cfg(not(windows))]
        Kind::Mp4 { .. } => {
            let _ = (bytes, ts_us, key);
            Err("Windows only".into())
        }
        Kind::Gif { .. } => Err("not an MP4 export".into()),
    })
}

/// One drawn frame (RGBA, w × h) of a GIF export.
pub fn gif_frame(job: &str, rgba: Vec<u8>) -> Result<(), String> {
    with_job(job, |j| {
        if rgba.len() != (j.opts.w * j.opts.h * 4) as usize {
            return Err("GIF frame size".into());
        }
        match &j.kind {
            Kind::Gif { tx: Some(tx), .. } => tx.send(rgba).map_err(|_| crate::i18n::t("GIF не записался", "The GIF was not written").to_owned()),
            _ => Err("not a GIF export".into()),
        }
    })
}

/// Ends the export: the sound goes in, the file is closed. Its path and size.
pub fn finish(job: &str) -> Result<Done, String> {
    let mut j = take_job(job).ok_or_else(|| crate::i18n::t("Экспорт уже закончился", "The export is over").to_owned())?;
    let result = match &mut j.kind {
        #[cfg(windows)]
        Kind::Mp4 { writer, frames, pcm, pcm_at } => {
            let w = writer.take().ok_or_else(|| crate::i18n::t("Нет кадров", "No frames").to_owned())?;
            // the rest of the sound
            write_sound(&w, pcm, pcm_at, pcm.len())?;
            log::info!("export: {} frames, {} ms of sound", frames, pcm.len() / 2 * 1000 / crate::capture::audio::RATE as usize);
            w.finish().map(|()| {
                // the index in front: the video starts playing before it is all loaded
                if let Err(err) = crate::faststart::run(&j.out) {
                    log::warn!("export: the index stays at the end: {err}");
                }
            })
        }
        #[cfg(not(windows))]
        Kind::Mp4 { .. } => Err("Windows only".into()),
        Kind::Gif { tx, done } => {
            drop(tx.take());
            done.take().map(|h| h.join().unwrap_or_else(|_| Err("GIF thread".into()))).unwrap_or(Ok(()))
        }
    };
    if let Err(err) = result {
        let _ = std::fs::remove_file(&j.out);
        return Err(err);
    }
    if let Some(srt) = j.opts.srt.as_ref().filter(|s| !s.trim().is_empty() && s.len() < 4_000_000)
        && let Err(err) = std::fs::write(j.out.with_extension("srt"), srt)
    {
        log::warn!("export: no .srt: {err}");
    }
    let bytes = std::fs::metadata(&j.out).map(|m| m.len()).unwrap_or(0);
    Ok(Done { path: j.out.to_string_lossy().into_owned(), bytes })
}

/// «Cancel»: the half-made file goes.
pub fn cancel(job: &str) {
    if let Some(mut j) = take_job(job) {
        if let Kind::Gif { tx, done } = &mut j.kind {
            drop(tx.take());
            if let Some(h) = done.take() {
                let _ = h.join();
            }
        }
        #[cfg(windows)]
        if let Kind::Mp4 { writer, .. } = &mut j.kind
            && let Some(w) = writer.take()
        {
            let _ = w.finish();
        }
        let _ = std::fs::remove_file(&j.out);
    }
}

// ---------------------------------------------------------------- the sound

/// A WAV's 16-bit samples (LuxCast's own: 48 kHz stereo), empty when it is not there.
pub fn read_wav(path: &Path) -> Vec<i16> {
    let Ok(b) = std::fs::read(path) else {
        return Vec::new();
    };
    // find the «data» chunk (ours is at 36, but read it as any WAV)
    let mut at = 12;
    while at + 8 <= b.len() {
        let id = &b[at..at + 4];
        let size = u32::from_le_bytes(b[at + 4..at + 8].try_into().unwrap_or_default()) as usize;
        if id == b"data" {
            let end = (at + 8 + size).min(b.len());
            let (pairs, _) = b[at + 8..end].as_chunks::<2>();
            return pairs.iter().map(|c| i16::from_le_bytes(*c)).collect();
        }
        at += 8 + size + (size & 1);
    }
    Vec::new()
}

/// The export's sound: the kept pieces (start, end, speed) of the PC's sound and the microphone, each
/// at its volume, a sped-up or slowed piece stretched with its pitch kept (stretch.rs), added and held
/// inside 16 bits, 48 kHz stereo.
#[cfg(test)]
pub fn mix(dir: &Path, pieces: &[(f64, f64, f64)], system: f32, mic: f32) -> Vec<i16> {
    to_i16(&mix_f32(dir, pieces, system, mic, false))
}

/// A sound's file, or its cleaned one when asked for and there.
fn cleaned(dir: &Path, file: &str, clean: bool) -> String {
    match crate::denoise::clean_name(file) {
        Some(c) if clean && dir.join(&c).is_file() => c,
        _ => file.to_owned(),
    }
}

fn to_i16(x: &[f32]) -> Vec<i16> {
    x.iter().map(|v| v.clamp(-32768.0, 32767.0) as i16).collect()
}

/// The export's whole sound: the pieces' mix, the narration on top at its places, evened out when asked.
pub fn sound(dir: &Path, o: &Opts) -> Vec<i16> {
    let rate = f64::from(crate::capture::audio::RATE);
    // the intro's silence first, the recording's sound, the outro's silence
    let lead = (o.lead.clamp(0.0, 30.0) * rate).round() as usize * 2;
    let mut acc = vec![0f32; lead];
    acc.extend(mix_f32(dir, &o.pieces(), o.system, o.mic, o.clean));
    acc.extend(std::iter::repeat_n(0f32, (o.trail.clamp(0.0, 30.0) * rate).round() as usize * 2));
    add_voices(&mut acc, dir, o, lead);
    if let Some(m) = o.music.as_ref().filter(|m| crate::music::name_ok(&m.file)) {
        let music = read_wav(&dir.join(&m.file));
        // the music goes quieter under the microphone and the narration (or, without them, the PC's sound)
        let speaks = (o.mic > 0.0 && dir.join("mic.wav").is_file()) || (o.voice > 0.0 && o.voices.iter().any(|v| voice_name_ok(&v.file)));
        let key = if speaks {
            let mut k = vec![0f32; lead];
            if o.mic > 0.0 {
                k.extend(mix_f32(dir, &o.pieces(), 0.0, o.mic, o.clean));
            }
            k.resize(acc.len(), 0.0);
            add_voices(&mut k, dir, o, lead);
            k
        } else {
            acc.clone()
        };
        crate::music::mix_into(&mut acc, &music, m, &key);
    }
    if o.loudness {
        let db = crate::loudness::normalize(&mut acc);
        log::info!("export: sound evened out by {db:+.1} dB");
    }
    to_i16(&acc)
}

/// The narration clips added into `acc` (the video's sound, `lead` samples of title card first).
fn add_voices(acc: &mut [f32], dir: &Path, o: &Opts, lead: usize) {
    if o.voice <= 0.0 {
        return;
    }
    let rate = f64::from(crate::capture::audio::RATE);
    for v in o.voices.iter().filter(|v| voice_name_ok(&v.file)) {
        let s = read_wav(&dir.join(cleaned(dir, &v.file, o.clean)));
        let at = lead + (v.at.max(0.0) * rate).round() as usize * 2;
        for (k, x) in s.iter().enumerate() {
            let Some(slot) = acc.get_mut(at + k) else { break };
            *slot += f32::from(*x) * o.voice;
        }
    }
}

/// [`mix`] before it is held inside 16 bits.
fn mix_f32(dir: &Path, pieces: &[(f64, f64, f64)], system: f32, mic: f32, clean: bool) -> Vec<f32> {
    let rate = f64::from(crate::capture::audio::RATE);
    let tracks: Vec<(Vec<i16>, f32)> =
        [("system.wav", system), ("mic.wav", mic)].iter().filter(|(_, v)| *v > 0.0).map(|(f, v)| (read_wav(&dir.join(cleaned(dir, f, clean))), *v)).filter(|(s, _)| !s.is_empty()).collect();
    let out_len = |a: f64, b: f64, r: f64| (((b - a).max(0.0) / r) * rate).round() as usize * 2;
    let total: usize = pieces.iter().map(|&(a, b, r)| out_len(a, b, r)).sum();
    let mut acc = vec![0f32; total];
    for (s, v) in &tracks {
        let mut at = 0;
        for &(a, b, r) in pieces {
            let from = (a.max(0.0) * rate).round() as usize * 2;
            let n = ((b - a).max(0.0) * rate).round() as usize * 2;
            let want = out_len(a, b, r);
            let src: Vec<f32> = (0..n).map(|k| s.get(from + k).map_or(0.0, |&x| f32::from(x))).collect();
            let y = if (r - 1.0).abs() < 1e-9 { src } else { crate::stretch::stretch(&src, r) };
            for k in 0..want {
                acc[at + k] += y.get(k).copied().unwrap_or(0.0) * v;
            }
            at += want;
        }
    }
    acc
}

// ---------------------------------------------------------------- GIF

fn gif_writer(path: &Path, o: &Opts, rx: Receiver<Vec<u8>>) -> Result<(), String> {
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    let mut enc = gif::Encoder::new(std::io::BufWriter::new(file), o.w as u16, o.h as u16, &[]).map_err(|e| e.to_string())?;
    if o.r#loop {
        enc.set_repeat(gif::Repeat::Infinite).map_err(|e| e.to_string())?;
    }
    // delays in hundredths of a second, carried so 15 fps stays 15 fps (7, 7, 6, …)
    let mut owed = 0.0f64;
    for mut rgba in rx {
        owed += 100.0 / f64::from(o.fps);
        let delay = owed.round().max(2.0);
        owed -= delay;
        let mut frame = gif::Frame::from_rgba_speed(o.w as u16, o.h as u16, &mut rgba, 10);
        frame.delay = delay as u16;
        enc.write_frame(&frame).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_free_paths() {
        assert_eq!(clean_name(" Запись 28.11 14:32 "), "Запись 28.11 1432");
        assert_eq!(clean_name("a/b\\c?<>|*\"."), "abc");
        let dir = std::env::temp_dir().join(format!("luxcast-free-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = free_path(&dir, "Демо", "mp4");
        std::fs::write(&a, b"").unwrap();
        assert_eq!(free_path(&dir, "Демо", "mp4"), dir.join("Демо (2).mp4"));
        assert_eq!(free_path(&dir, "  ", "gif"), dir.join("LuxCast.gif"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn annexb_units_and_parameter_sets() {
        let s = [0, 0, 0, 1, 0x67, 1, 2, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65, 9, 9];
        let units = nal_units(&s);
        assert_eq!(units, vec![&[0x67, 1, 2][..], &[0x68, 3][..], &[0x65, 9, 9][..]]);
        assert_eq!(parameter_sets(&s), vec![0, 0, 0, 1, 0x67, 1, 2, 0, 0, 0, 1, 0x68, 3]);
        assert!(parameter_sets(&[0, 0, 1, 0x41, 5]).is_empty(), "a P-frame has none");
        let aud = [0, 0, 1, 0x09, 0xf0, 0, 0, 1, 0x65, 7];
        assert_eq!(four_byte_starts(&aud), vec![0, 0, 0, 1, 0x65, 7], "four-byte start codes, no delimiter");
    }

    #[test]
    fn the_sound_is_mixed_from_the_kept_pieces() {
        let dir = std::env::temp_dir().join(format!("luxcast-mix-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 1 s of 1000 on the PC's track, 1 s of 30000 on the microphone's
        let write = |name: &str, v: i16| {
            let mut w = crate::capture::audio::Wav::create(&dir.join(name), 2, 48_000).unwrap();
            w.write(&vec![f32::from(v) / 32767.0; 96_000]).unwrap();
            w.finish().unwrap();
        };
        write("system.wav", 1000);
        write("mic.wav", 30000);
        let pcm = mix(&dir, &[(0.0, 0.25, 1.0), (0.5, 0.75, 1.0)], 1.0, 0.5);
        assert_eq!(pcm.len(), 2 * 12_000 * 2, "half a second, stereo");
        assert!((i32::from(pcm[0]) - 16000).abs() <= 2, "{}", pcm[0]);
        let loud = mix(&dir, &[(0.0, 0.1, 1.0)], 2.0, 2.0);
        assert_eq!(loud[0], 32767, "held inside 16 bits");
        assert!(mix(&dir, &[(0.0, 0.1, 1.0)], 0.0, 0.0).iter().all(|&s| s == 0));
        // a second at 2×: half a second of sound, as loud
        let fast = mix(&dir, &[(0.0, 1.0, 2.0)], 1.0, 0.0);
        assert_eq!(fast.len(), 24_000 * 2);
        assert!((i32::from(fast[10_000]) - 1000).abs() <= 2, "{}", fast[10_000]);
        // the narration on top at 0.5 s of the video; nothing but voice-<n>.wav is read
        let mut w = crate::capture::audio::Wav::create(&dir.join("voice-1.wav"), 2, 48_000).unwrap();
        w.write(&vec![2000.0 / 32767.0; 9_600]).unwrap();
        w.finish().unwrap();
        let o: Opts = serde_json::from_value(serde_json::json!({"format": "mp4", "w": 2, "h": 2, "fps": 30, "name": "t", "kept": [[0.0, 1.0]], "system": 1.0, "mic": 0.0, "voices": [{"file": "voice-1.wav", "at": 0.5}, {"file": "../system.wav", "at": 0.0}]})).unwrap();
        let s = sound(&dir, &o);
        assert_eq!(s.len(), 96_000);
        assert!((i32::from(s[0]) - 1000).abs() <= 2 && (i32::from(s[48_000 + 10]) - 3000).abs() <= 3, "{} {}", s[0], s[48_010]);
        assert!(voice_name_ok("voice-17.wav") && !voice_name_ok("voice-.wav") && !voice_name_ok("voice-1.wav.exe"));
        // title cards: silence before and after, the narration moved with the picture
        let o: Opts =
            serde_json::from_value(serde_json::json!({"format": "mp4", "w": 2, "h": 2, "fps": 30, "name": "t", "kept": [[0.0, 1.0]], "system": 1.0, "mic": 0.0, "lead": 0.5, "trail": 0.25})).unwrap();
        let s = sound(&dir, &o);
        assert_eq!(s.len(), (24_000 + 48_000 + 12_000) * 2);
        assert!(s[0] == 0 && (i32::from(s[48_000 + 10]) - 1000).abs() <= 2 && s[s.len() - 1] == 0);
        assert!(read_wav(&dir.join("none.wav")).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_gif_is_written() {
        let _turn = crate::testing::serial();
        let dir = std::env::temp_dir().join(format!("luxcast-gif-{}", std::process::id()));
        let rec = dir.join("rec");
        std::fs::create_dir_all(&rec).unwrap();
        std::fs::write(rec.join("meta.json"), "{}").unwrap();
        let o = Opts {
            format: "gif".into(),
            w: 32,
            h: 16,
            fps: 15,
            name: "t".into(),
            kept: vec![vec![0.0, 1.0]],
            system: 1.0,
            mic: 1.0,
            voices: Vec::new(),
            voice: 1.0,
            loudness: false,
            srt: None,
            clean: false,
            music: None,
            lead: 0.0,
            trail: 0.0,
            r#loop: true,
        };
        let s = begin(&rec, &dir, o).unwrap();
        for i in 0..3u8 {
            gif_frame(&s.job, vec![i * 80; 32 * 16 * 4]).unwrap();
        }
        assert!(gif_frame(&s.job, vec![0; 10]).is_err(), "wrong size");
        let d = finish(&s.job).unwrap();
        let b = std::fs::read(&d.path).unwrap();
        assert_eq!(&b[..6], b"GIF89a");
        assert!(finish(&s.job).is_err(), "once");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
