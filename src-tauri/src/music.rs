//! The music under a video: a sound file of the user's (MP3, WAV, M4A, FLAC… decoded by Media Foundation)
//! or a track the editor composed (musicgen.ts), kept as `music-<n>.wav` (48 kHz stereo) in the
//! recording's folder. In the export it runs from the first frame to the last (title cards too), looped
//! when shorter, faded in and out, and quieter while someone speaks (ducking).

use std::path::Path;

use serde::{Deserialize, Serialize};

const RATE: f64 = 48_000.0;

/// A music file in a recording's folder.
#[derive(Serialize, Debug, Clone)]
pub struct Clip {
    pub file: String,
    pub name: String,
    pub dur_ms: u64,
}

/// What the export does with the music.
#[derive(Deserialize, Debug, Clone)]
pub struct MusicOpts {
    pub file: String,
    /// 0 … 1
    pub volume: f32,
    /// How much quieter under speech: 0 (not at all) … 0.9.
    #[serde(default)]
    pub duck: f32,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    /// Seconds into the music where the video starts.
    #[serde(default)]
    pub offset: f64,
}

/// `music-<digits>.wav`: the only names the music may have.
pub fn name_ok(name: &str) -> bool {
    name.strip_prefix("music-").and_then(|r| r.strip_suffix(".wav")).is_some_and(|d| !d.is_empty() && d.len() <= 20 && d.bytes().all(|b| b.is_ascii_digit()))
}

/// Writes 48 kHz stereo floats (−1 … 1) as a new music file in `dir`.
pub fn save(dir: &Path, samples: &[f32], name: &str) -> Result<Clip, String> {
    if samples.len() < 2 {
        return Err("no sound".into());
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let file = format!("music-{stamp}.wav");
    let mut w = crate::capture::audio::Wav::create(&dir.join(&file), 2, 48_000).map_err(|e| e.to_string())?;
    w.write(samples).map_err(|e| e.to_string())?;
    w.finish().map_err(|e| e.to_string())?;
    Ok(Clip { file, name: name.chars().take(80).collect(), dur_ms: (samples.len() as f64 / 2.0 / RATE * 1000.0) as u64 })
}

/// A sound file of the user's, decoded and kept in `dir`.
#[cfg(windows)]
pub fn import(dir: &Path, src: &Path) -> Result<Clip, String> {
    let s = crate::import::decode_audio(src)?.ok_or_else(|| crate::i18n::t("В файле нет звука", "The file has no sound").to_owned())?;
    let name = src.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Music".into());
    save(dir, &s, &name)
}

/// How loud the music is in each 50 ms window: 1, or `1 − duck` where `key` (the speech, interleaved
/// stereo at i16 scale) is above −42 dBFS, held 0.3 s, going down in 0.12 s and back up in 0.6 s.
pub fn duck_gains(key: &[f32], duck: f32) -> Vec<f32> {
    let win = (RATE * 0.05) as usize * 2;
    let n = key.len().div_ceil(win.max(1));
    let low = 1.0 - duck.clamp(0.0, 0.9);
    let mut loud = vec![false; n];
    for (i, w) in key.chunks(win).enumerate() {
        let rms = (w.iter().map(|v| v * v).sum::<f32>() / w.len().max(1) as f32).sqrt() / 32768.0;
        loud[i] = 20.0 * rms.max(1e-9).log10() > -42.0;
    }
    // held: 6 windows after the voice stops
    let mut held = loud.clone();
    let mut left = 0;
    for (i, l) in loud.iter().enumerate() {
        if *l {
            left = 6;
        } else if left > 0 {
            left -= 1;
            held[i] = true;
        }
    }
    let (down, up) = (1.0 - (-0.05f32 / 0.12).exp(), 1.0 - (-0.05f32 / 0.6).exp());
    let mut g = 1.0f32;
    held.iter()
        .map(|h| {
            let target = if *h { low } else { 1.0 };
            g += (target - g) * if target < g { down } else { up };
            g
        })
        .collect()
}

/// Mixes `music` (i16, looped from `o.offset`) into `acc` (interleaved stereo, i16 scale), ducked by `key`.
pub fn mix_into(acc: &mut [f32], music: &[i16], o: &MusicOpts, key: &[f32]) {
    let frames = acc.len() / 2;
    let mframes = music.len() / 2;
    if frames == 0 || mframes == 0 || o.volume <= 0.0 {
        return;
    }
    let gains = if o.duck > 0.0 { duck_gains(key, o.duck) } else { Vec::new() };
    let start = (o.offset.max(0.0) * RATE) as usize;
    let fi = (o.fade_in.max(0.0) * RATE) as usize;
    let fo = (o.fade_out.max(0.0) * RATE) as usize;
    let win = (RATE * 0.05) as usize;
    for i in 0..frames {
        let src = (start + i) % mframes;
        let mut g = o.volume.min(1.0);
        if fi > 0 && i < fi {
            g *= i as f32 / fi as f32;
        }
        if fo > 0 && frames - i < fo {
            g *= (frames - i) as f32 / fo as f32;
        }
        if !gains.is_empty() {
            // between the windows' gains, linearly
            let p = i as f32 / win as f32;
            let k = (p.floor() as usize).min(gains.len() - 1);
            let n = (k + 1).min(gains.len() - 1);
            let f = p - p.floor();
            g *= gains[k] * (1.0 - f) + gains[n] * f;
        }
        acc[i * 2] += f32::from(music[src * 2]) * g;
        acc[i * 2 + 1] += f32::from(music[src * 2 + 1]) * g;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert!(name_ok("music-1795.wav") && !name_ok("music-.wav") && !name_ok("music-1.mp3") && !name_ok("../music-1.wav") && !name_ok("system.wav"));
    }

    #[test]
    fn ducked_under_speech_then_back() {
        // 1 s of silence, 1 s of «speech», 2 s of silence
        let sec = 96_000;
        let mut key = vec![0f32; sec];
        key.extend(std::iter::repeat_n(8000.0f32, sec));
        key.extend(std::iter::repeat_n(0f32, 2 * sec));
        let g = duck_gains(&key, 0.7);
        assert!((g[10] - 1.0).abs() < 1e-3, "quiet before: {}", g[10]);
        assert!((g[35] - 0.3).abs() < 0.02, "down under speech: {}", g[35]);
        assert!(g[79] > 0.95, "back up after: {}", g[79]);
    }

    #[test]
    fn looped_faded_and_at_its_volume() {
        // a constant music of 0.5 s against 2 s of video
        let music = vec![10_000i16; 48_000];
        let mut acc = vec![0f32; 192_000];
        let o = MusicOpts { file: "music-1.wav".into(), volume: 0.5, duck: 0.0, fade_in: 0.5, fade_out: 0.5, offset: 0.0 };
        mix_into(&mut acc, &music, &o, &[]);
        assert!(acc[0].abs() < 1.0, "silent at the start: {}", acc[0]);
        assert!((acc[2 * 48_000] - 5000.0).abs() < 1.0, "at volume after the fade, looped: {}", acc[2 * 48_000]);
        assert!(acc[acc.len() - 2].abs() < 10.0, "faded out at the end");
    }
}
