//! The camera (webcam) beside the screen: Media Foundation's source reader gives its frames as NV12
//! (decoding MJPG or converting YUY2 itself), at most 1280 × 720 and about 30 a second; they are
//! encoded to H.264 into `camera.mp4` on the recording's clock, so the editor puts the camera's picture
//! by the screen's. Only a recording with «Camera» on opens it; listing the cameras does not turn one on.

use serde::Serialize;

/// A camera Windows knows: its id (the device's symbolic link) and name.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

/// What the camera's recording came to.
#[derive(Clone, Debug, Default)]
pub struct Summary {
    pub frames: u64,
    /// The recording time of the camera's first frame, µs (its picture starts there).
    pub start_us: i64,
}

/// The mode to ask a camera for: the biggest picture up to 1280 × 720, then the frame rate nearest 30.
pub fn pick_mode(modes: &[(u32, u32, f64)]) -> Option<usize> {
    let fits = |&(w, h, _): &(u32, u32, f64)| w * h <= 1280 * 720 && w >= 160;
    let score = |&(w, h, fps): &(u32, u32, f64)| ((w * h) as f64) * 1000.0 - (fps - 30.0).abs() - if fps < 14.0 { 1e9 } else { 0.0 };
    modes.iter().enumerate().filter(|(_, m)| fits(m)).max_by(|a, b| score(a.1).total_cmp(&score(b.1))).map(|(i, _)| i)
}

#[cfg(windows)]
pub use imp::{list, run};

#[cfg(not(windows))]
pub fn list() -> Vec<Device> {
    Vec::new()
}

#[cfg(windows)]
mod imp {
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};

    use windows::Win32::Media::MediaFoundation::*;
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoTaskMemFree};
    use windows::core::{GUID, PWSTR};

    use super::super::clock::{RecClock, qpc};
    use super::super::mf::{Writer, startup};
    use super::{Device, Summary, pick_mode};

    const STREAM: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;

    fn attributes(n: u32) -> Result<IMFAttributes, String> {
        let mut a: Option<IMFAttributes> = None;
        // SAFETY: out pointer to a local.
        unsafe { MFCreateAttributes(&mut a, n) }.map_err(|e| e.to_string())?;
        a.ok_or_else(|| "no attributes".to_owned())
    }

    /// The video capture devices as Windows lists them (none is opened).
    fn sources() -> Result<Vec<IMFActivate>, String> {
        startup()?;
        let attrs = attributes(1)?;
        // SAFETY: COM calls on live objects; the array Windows gives is read within its count and freed.
        unsafe {
            attrs.SetGUID(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID).map_err(|e| e.to_string())?;
            let mut arr: *mut Option<IMFActivate> = std::ptr::null_mut();
            let mut count = 0u32;
            MFEnumDeviceSources(&attrs, &mut arr, &mut count).map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for i in 0..count as usize {
                if let Some(a) = std::ptr::read(arr.add(i)) {
                    out.push(a);
                }
            }
            CoTaskMemFree(Some(arr.cast()));
            Ok(out)
        }
    }

    fn text(a: &IMFActivate, key: &GUID) -> String {
        let mut p = PWSTR::null();
        let mut n = 0u32;
        // SAFETY: Windows allocates the string; it is copied and freed.
        unsafe {
            if a.GetAllocatedString(key, &mut p, &mut n).is_err() || p.is_null() {
                return String::new();
            }
            let s = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0.cast()));
            s
        }
    }

    /// The cameras (none is turned on).
    pub fn list() -> Vec<Device> {
        // SAFETY: COM for this thread (a second call is fine).
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        sources()
            .unwrap_or_default()
            .iter()
            .map(|a| Device { id: text(a, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK), name: text(a, &MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME) })
            .filter(|d| !d.id.is_empty())
            .collect()
    }

    fn pair(v: u64) -> (u32, u32) {
        ((v >> 32) as u32, (v & 0xffff_ffff) as u32)
    }

    /// Records the camera `device` (its id; empty: the first one) into `path` until `stop`, on `clock`.
    pub fn run(path: &Path, device: &str, clock: &RecClock, stop: &AtomicBool) -> Result<Summary, String> {
        // SAFETY: COM for this thread.
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let all = sources()?;
        let act = all.iter().find(|a| !device.is_empty() && text(a, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK) == device).or_else(|| all.first()).ok_or("no camera")?;
        // SAFETY: COM calls on live objects; buffers are locked only while copied, within their length.
        unsafe {
            let source: IMFMediaSource = act.ActivateObject().map_err(|e| format!("camera: {e}"))?;
            let attrs = attributes(2)?;
            let _ = attrs.SetUINT32(&MF_SOURCE_READER_ENABLE_ADVANCED_VIDEO_PROCESSING, 1);
            let reader = MFCreateSourceReaderFromMediaSource(&source, &attrs).map_err(|e| format!("camera: {e}"))?;
            // the camera's modes; the best one
            let mut natives = Vec::new();
            let mut modes = Vec::new();
            for i in 0..512 {
                let Ok(t) = reader.GetNativeMediaType(STREAM, i) else { break };
                let (w, h) = t.GetUINT64(&MF_MT_FRAME_SIZE).map(pair).unwrap_or((0, 0));
                let (num, den) = t.GetUINT64(&MF_MT_FRAME_RATE).map(pair).unwrap_or((30, 1));
                modes.push((w, h, f64::from(num) / f64::from(den.max(1))));
                natives.push(t);
            }
            let pick = pick_mode(&modes).ok_or("camera: no mode")?;
            reader.SetCurrentMediaType(STREAM, None, &natives[pick]).map_err(|e| format!("camera mode: {e}"))?;
            let (w, h, fps) = modes[pick];
            let out = MFCreateMediaType().map_err(|e| e.to_string())?;
            out.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
            out.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12).map_err(|e| e.to_string())?;
            out.SetUINT64(&MF_MT_FRAME_SIZE, (u64::from(w) << 32) | u64::from(h)).map_err(|e| e.to_string())?;
            reader.SetCurrentMediaType(STREAM, None, &out).map_err(|e| format!("camera NV12: {e}"))?;
            let cur = reader.GetCurrentMediaType(STREAM).map_err(|e| e.to_string())?;
            let (w, h) = cur.GetUINT64(&MF_MT_FRAME_SIZE).map(pair).unwrap_or((w, h));
            let stride = cur.GetUINT32(&MF_MT_DEFAULT_STRIDE).map(|s| s as i32).unwrap_or(w as i32).unsigned_abs().max(w) as usize;
            let rate = fps.round().clamp(5.0, 60.0) as u32;
            let writer = Writer::video(path, w, h, rate, (w * h * rate / 8).max(1_500_000))?;
            log::info!("camera: {w}×{h} at {fps:.0} fps (stride {stride})");
            let (wu, hu) = (w as usize, h as usize);
            let size = wu * hu * 3 / 2;
            let mut tight = vec![0u8; size];
            let mut sum = Summary { start_us: -1, ..Default::default() };
            let mut last = -1i64;
            let frame_hns = 10_000_000 / i64::from(rate);
            while !stop.load(Ordering::SeqCst) {
                let mut flags = 0u32;
                let mut sample: Option<IMFSample> = None;
                if let Err(e) = reader.ReadSample(STREAM, 0, None, Some(&mut flags), None, Some(&mut sample)) {
                    log::warn!("camera: {e}");
                    break;
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    break;
                }
                let Some(sample) = sample else { continue };
                // on the recording's clock (none before the screen's first frame, none while paused)
                let Some(rec) = clock.rec_us(qpc()) else { continue };
                if sum.start_us < 0 {
                    sum.start_us = rec;
                }
                let t = (rec - sum.start_us) * 10;
                if t <= last {
                    continue;
                }
                let Ok(buf) = sample.ConvertToContiguousBuffer() else { continue };
                let mut p = std::ptr::null_mut();
                let mut len = 0u32;
                if buf.Lock(&mut p, None, Some(&mut len)).is_err() {
                    continue;
                }
                let src = std::slice::from_raw_parts(p, len as usize);
                let ok = repack(src, stride, wu, hu, &mut tight);
                let _ = buf.Unlock();
                if !ok {
                    continue;
                }
                writer.video_sample(&tight, t, frame_hns, sum.frames == 0)?;
                last = t;
                sum.frames += 1;
            }
            let _ = source.Shutdown();
            writer.finish()?;
            Ok(sum)
        }
    }

    /// NV12 with rows `stride` apart into a tight `w` × `h` copy; false when the buffer is short.
    fn repack(src: &[u8], stride: usize, w: usize, h: usize, dst: &mut [u8]) -> bool {
        if src.len() < stride * h + stride * h / 2 - (stride - w) {
            return false;
        }
        for y in 0..h {
            dst[y * w..(y + 1) * w].copy_from_slice(&src[y * stride..y * stride + w]);
        }
        let uv = stride * h;
        for y in 0..h / 2 {
            dst[w * h + y * w..w * h + (y + 1) * w].copy_from_slice(&src[uv + y * stride..uv + y * stride + w]);
        }
        true
    }

    #[cfg(test)]
    mod tests {
        use super::repack;

        #[test]
        fn rows_are_packed_tight() {
            // 4 × 2 NV12 in rows of 6
            let src: Vec<u8> = (0..18).collect();
            let mut dst = vec![0u8; 12];
            assert!(repack(&src, 6, 4, 2, &mut dst));
            assert_eq!(dst, vec![0, 1, 2, 3, 6, 7, 8, 9, 12, 13, 14, 15]);
            assert!(!repack(&src[..10], 6, 4, 2, &mut dst));
        }

        /// Read-only: the cameras listed (none turned on).
        #[test]
        fn cameras_are_listed() {
            let _ = super::list();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::pick_mode;

    #[test]
    fn the_mode_is_720p_near_30() {
        let modes = [(640, 480, 30.0), (1280, 720, 10.0), (1280, 720, 30.0), (1920, 1080, 30.0), (1280, 720, 60.0), (160, 120, 30.0)];
        assert_eq!(pick_mode(&modes), Some(2));
        assert_eq!(pick_mode(&[(1920, 1080, 30.0)]), None);
        assert_eq!(pick_mode(&[(640, 480, 5.0), (320, 240, 30.0)]), Some(1), "a slide show is worse than a small picture");
    }
}
