//! «Open a video»: an MP4 from elsewhere (OBS, a phone, another recorder; H.264) becomes a recording in
//! the list and opens in the editor: the file copied as `screen.mp4`, its sound decoded by Media
//! Foundation into `system.wav` (48 kHz stereo), a thumbnail from its first frame, an empty cursor log
//! (no cursor, no clicks: the auto-zoom has nothing to go on, zooms are made by hand).

use std::path::Path;

/// The frame rate of samples `pts` (µs): their count over their span, 1 … 240.
pub fn fps_of(pts: &[i64]) -> u32 {
    let (Some(a), Some(b)) = (pts.iter().min(), pts.iter().max()) else { return 30 };
    if pts.len() < 2 || b <= a {
        return 30;
    }
    (((pts.len() - 1) as f64 * 1e6 / (b - a) as f64).round() as u32).clamp(1, 240)
}

/// Interleaved `channels` at `rate` → 48 kHz stereo (mono doubled, more than two: the first two).
pub fn to_48k_stereo(x: &[f32], channels: usize, rate: u32) -> Vec<f32> {
    let ch = channels.max(1);
    let frames = x.len() / ch;
    let stereo: Vec<[f32; 2]> = (0..frames).map(|i| [x[i * ch], x[i * ch + if ch > 1 { 1 } else { 0 }]]).collect();
    if rate == 48_000 || frames == 0 {
        return stereo.iter().flatten().copied().collect();
    }
    let out_n = (frames as f64 * 48_000.0 / f64::from(rate)).round() as usize;
    let mut out = Vec::with_capacity(out_n * 2);
    for j in 0..out_n {
        let p = j as f64 * f64::from(rate) / 48_000.0;
        let i = (p.floor() as usize).min(frames - 1);
        let f = (p - i as f64) as f32;
        let n = (i + 1).min(frames - 1);
        for (a, b) in stereo[i].iter().zip(&stereo[n]) {
            out.push(a * (1.0 - f) + b * f);
        }
    }
    out
}

/// Makes a recording of the video `src`: its id.
#[cfg(windows)]
pub fn import(src: &Path) -> Result<String, String> {
    let track = crate::demux::read(src).map_err(|e| format!("{} ({e})", crate::i18n::t("Нужен MP4 с видео H.264", "An MP4 with H.264 video is needed")))?;
    let pts: Vec<i64> = track.samples.iter().map(|s| s.pts_us).collect();
    if pts.is_empty() {
        return Err(crate::i18n::t("В видео нет кадров", "The video has no frames").into());
    }
    let fps = fps_of(&pts);
    let span = pts.iter().max().unwrap_or(&0) - pts.iter().min().unwrap_or(&0);
    let duration_ms = (span / 1000) as u64 + 1000 / u64::from(fps);
    let id = crate::library::new_id();
    let dir = crate::paths::recordings_dir().join(&id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let made = (|| -> Result<crate::capture::Meta, String> {
        std::fs::copy(src, dir.join("screen.mp4")).map_err(|e| e.to_string())?;
        let sound = imp::decode_audio(src).unwrap_or_else(|e| {
            log::warn!("import: no sound ({e})");
            None
        });
        if let Some(s) = &sound {
            let mut w = crate::capture::audio::Wav::create(&dir.join("system.wav"), 2, 48_000).map_err(|e| e.to_string())?;
            w.write(s).map_err(|e| e.to_string())?;
            w.finish().map_err(|e| e.to_string())?;
        }
        match imp::first_frame(src, 320) {
            Ok((rgba, w, h)) => crate::capture::write_png(&dir.join("thumb.png"), &rgba, w, h)?,
            Err(e) => log::warn!("import: no thumbnail ({e})"),
        }
        let log = serde_json::json!({ "version": 1, "w": track.width, "h": track.height, "moves": [], "clicks": [], "shapes": [], "kinds": [], "keys": [] });
        std::fs::write(dir.join("cursor.json"), log.to_string()).map_err(|e| e.to_string())?;
        let name = src.file_stem().map(|s| s.to_string_lossy().chars().take(120).collect()).unwrap_or_else(|| "Video".to_owned());
        let created = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        Ok(crate::capture::Meta {
            id: id.clone(),
            name,
            created,
            source: "import".into(),
            w: track.width,
            h: track.height,
            fps,
            duration_ms,
            system_audio: sound.is_some(),
            encoder: "import".into(),
            frames: pts.len() as u64,
            ..Default::default()
        })
    })();
    match made {
        Ok(meta) => {
            let text = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
            std::fs::write(dir.join("meta.json"), text).map_err(|e| e.to_string())?;
            log::info!("import: {} as {id} ({}×{}, {fps} fps, {} ms)", src.display(), meta.w, meta.h, meta.duration_ms);
            Ok(id)
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            Err(e)
        }
    }
}

/// A file's sound as 48 kHz stereo floats (−1 … 1), or none when it has no sound.
#[cfg(windows)]
pub fn decode_audio(src: &Path) -> Result<Option<Vec<f32>>, String> {
    imp::decode_audio(src)
}

#[cfg(windows)]
mod imp {
    use std::path::Path;

    use windows::Win32::Media::MediaFoundation::*;
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
    use windows::core::HSTRING;

    const AUDIO: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
    const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
    const ALL: u32 = MF_SOURCE_READER_ALL_STREAMS.0 as u32;

    fn reader(src: &Path, video_processing: bool) -> Result<IMFSourceReader, String> {
        crate::capture::mf::startup()?;
        // SAFETY: COM for this thread; MF calls with live objects.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let mut attrs: Option<IMFAttributes> = None;
            MFCreateAttributes(&mut attrs, 1).map_err(|e| e.to_string())?;
            let attrs = attrs.ok_or("attributes")?;
            if video_processing {
                let _ = attrs.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1);
            }
            MFCreateSourceReaderFromURL(&HSTRING::from(src.as_os_str()), &attrs).map_err(|e| e.to_string())
        }
    }

    /// The file's sound as 48 kHz stereo floats, or none when it has no sound.
    pub fn decode_audio(src: &Path) -> Result<Option<Vec<f32>>, String> {
        let r = reader(src, false)?;
        // SAFETY: as above; each buffer is read while locked, within its length.
        unsafe {
            let _ = r.SetStreamSelection(ALL, false);
            if r.SetStreamSelection(AUDIO, true).is_err() {
                return Ok(None);
            }
            let t = MFCreateMediaType().map_err(|e| e.to_string())?;
            t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio).map_err(|e| e.to_string())?;
            t.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_Float).map_err(|e| e.to_string())?;
            if r.SetCurrentMediaType(AUDIO, None, &t).is_err() {
                return Ok(None);
            }
            let cur = r.GetCurrentMediaType(AUDIO).map_err(|e| e.to_string())?;
            let channels = cur.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).unwrap_or(2) as usize;
            let rate = cur.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND).unwrap_or(48_000);
            let mut all: Vec<f32> = Vec::new();
            loop {
                let mut flags = 0u32;
                let mut sample: Option<IMFSample> = None;
                r.ReadSample(AUDIO, 0, None, Some(&mut flags), None, Some(&mut sample)).map_err(|e| e.to_string())?;
                if let Some(s) = sample
                    && let Ok(buf) = s.ConvertToContiguousBuffer()
                {
                    let mut p = std::ptr::null_mut();
                    let mut len = 0u32;
                    if buf.Lock(&mut p, None, Some(&mut len)).is_ok() {
                        let n = len as usize / 4;
                        all.extend_from_slice(std::slice::from_raw_parts(p.cast::<f32>(), n));
                        let _ = buf.Unlock();
                    }
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    break;
                }
            }
            if all.is_empty() {
                return Ok(None);
            }
            Ok(Some(super::to_48k_stereo(&all, channels, rate)))
        }
    }

    /// The first frame, `width` px wide, as RGBA: its pixels and size.
    pub fn first_frame(src: &Path, width: u32) -> Result<(Vec<u8>, u32, u32), String> {
        let r = reader(src, true)?;
        // SAFETY: as above.
        unsafe {
            let _ = r.SetStreamSelection(ALL, false);
            r.SetStreamSelection(VIDEO, true).map_err(|e| e.to_string())?;
            let t = MFCreateMediaType().map_err(|e| e.to_string())?;
            t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
            t.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32).map_err(|e| e.to_string())?;
            r.SetCurrentMediaType(VIDEO, None, &t).map_err(|e| e.to_string())?;
            let cur = r.GetCurrentMediaType(VIDEO).map_err(|e| e.to_string())?;
            let size = cur.GetUINT64(&MF_MT_FRAME_SIZE).map_err(|e| e.to_string())?;
            let (w, h) = ((size >> 32) as usize, (size & 0xffff_ffff) as usize);
            let stride = cur.GetUINT32(&MF_MT_DEFAULT_STRIDE).map(|s| s as i32).unwrap_or((w * 4) as i32);
            for _ in 0..30 {
                let mut flags = 0u32;
                let mut sample: Option<IMFSample> = None;
                r.ReadSample(VIDEO, 0, None, Some(&mut flags), None, Some(&mut sample)).map_err(|e| e.to_string())?;
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    break;
                }
                let Some(s) = sample else { continue };
                let buf = s.ConvertToContiguousBuffer().map_err(|e| e.to_string())?;
                let mut p = std::ptr::null_mut();
                let mut len = 0u32;
                buf.Lock(&mut p, None, Some(&mut len)).map_err(|e| e.to_string())?;
                let px = std::slice::from_raw_parts(p, len as usize);
                // BGRX rows (bottom-up when the stride is negative), taken down to `width`
                let tw = width.min(w as u32).max(1) as usize;
                let th = ((h * tw) / w.max(1)).max(1);
                let rowb = stride.unsigned_abs() as usize;
                let mut out = vec![0u8; tw * th * 4];
                for y in 0..th {
                    let sy = y * h / th;
                    let row = if stride < 0 { h - 1 - sy } else { sy };
                    for x in 0..tw {
                        let sx = x * w / tw;
                        let i = row * rowb + sx * 4;
                        if i + 3 < px.len() {
                            out[(y * tw + x) * 4..(y * tw + x) * 4 + 4].copy_from_slice(&[px[i + 2], px[i + 1], px[i], 255]);
                        }
                    }
                }
                let _ = buf.Unlock();
                return Ok((out, tw as u32, th as u32));
            }
            Err("no frame".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_rate_and_sound_shape() {
        let pts: Vec<i64> = (0..61).map(|i| i * 16_667).collect();
        assert_eq!(fps_of(&pts), 60);
        assert_eq!(fps_of(&[5]), 30);
        // mono 44.1 kHz: two channels, 48 kHz
        let mono = vec![0.5f32; 44_100];
        let s = to_48k_stereo(&mono, 1, 44_100);
        assert_eq!(s.len(), 96_000);
        assert!((s[1001] - 0.5).abs() < 1e-6);
        // six channels: the first two kept
        let six: Vec<f32> = (0..12).map(|i| i as f32).collect();
        assert_eq!(to_48k_stereo(&six, 6, 48_000), vec![0.0, 1.0, 6.0, 7.0]);
    }
}
