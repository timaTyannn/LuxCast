//! Media Foundation's sink writer: the MP4 files LuxCast writes. Windows carries the H.264 and AAC
//! encoders (the video card's own one when there is one), so LuxCast needs no FFmpeg for this.
//!
//! - [`Writer::video`]: the recording, NV12 frames in, H.264 High out, in a fragmented MP4 (what was
//!   written stays playable if the app or the PC falls over mid-recording).
//! - [`Writer::export`]: the editor's export, H.264 already encoded by the page (Annex B) written as it
//!   is, and 16-bit PCM sound encoded to AAC; a plain MP4 with its index in front (plays at once online).

#![cfg(windows)]

use std::path::Path;

use windows::Win32::Media::MediaFoundation::*;
use windows::core::{GUID, HSTRING, Interface};

/// Media Foundation up for this process (counted by Windows; never shut down here: the app ends).
pub fn startup() -> Result<(), String> {
    static DONE: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
    DONE.get_or_init(|| {
        // SAFETY: a plain call; MF counts its users.
        unsafe { MFStartup(MF_VERSION, MFSTARTUP_FULL) }.map_err(|e| format!("Media Foundation: {e}"))
    })
    .clone()
}

fn pack(hi: u32, lo: u32) -> u64 {
    (u64::from(hi) << 32) | u64::from(lo)
}

fn attributes(n: u32) -> Result<IMFAttributes, String> {
    let mut a: Option<IMFAttributes> = None;
    // SAFETY: out pointer to a local.
    unsafe { MFCreateAttributes(&mut a, n) }.map_err(|e| e.to_string())?;
    a.ok_or_else(|| "no attributes".to_owned())
}

/// H.264 of `w` × `h` at `fps`, the BT.709 colours the page and every player expect.
fn h264_type(w: u32, h: u32, fps: u32, bitrate: u32) -> windows::core::Result<IMFMediaType> {
    // SAFETY: plain attribute calls on a fresh media type.
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        t.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
        t.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
        t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        t.SetUINT64(&MF_MT_FRAME_SIZE, pack(w, h))?;
        t.SetUINT64(&MF_MT_FRAME_RATE, pack(fps, 1))?;
        t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack(1, 1))?;
        t.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
        colours(&t)?;
        Ok(t)
    }
}

fn colours(t: &IMFMediaType) -> windows::core::Result<()> {
    // SAFETY: plain attribute calls.
    unsafe {
        t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
        t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)
    }
}

fn nv12_type(w: u32, h: u32, fps: u32) -> windows::core::Result<IMFMediaType> {
    // SAFETY: plain attribute calls on a fresh media type.
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        t.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
        t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        t.SetUINT64(&MF_MT_FRAME_SIZE, pack(w, h))?;
        t.SetUINT64(&MF_MT_FRAME_RATE, pack(fps, 1))?;
        t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack(1, 1))?;
        t.SetUINT32(&MF_MT_DEFAULT_STRIDE, w)?;
        colours(&t)?;
        Ok(t)
    }
}

/// 16-bit PCM, or AAC at 192 kbit/s, of `rate` Hz and `channels`.
fn audio_type(aac: bool, rate: u32, channels: u32) -> windows::core::Result<IMFMediaType> {
    // SAFETY: plain attribute calls on a fresh media type.
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        t.SetGUID(&MF_MT_SUBTYPE, if aac { &MFAudioFormat_AAC } else { &MFAudioFormat_PCM })?;
        t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, rate)?;
        t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, channels)?;
        if aac {
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24_000)?;
            t.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)?;
        } else {
            t.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, channels * 2)?;
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * channels * 2)?;
            t.SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)?;
        }
        Ok(t)
    }
}

/// One MP4 being written.
pub struct Writer {
    sink: IMFSinkWriter,
    video: u32,
    audio: Option<u32>,
    /// The encoder Windows chose, for the log and meta.json («NVIDIA H.264 Encoder MFT», hardware).
    pub encoder: String,
    pub hardware: bool,
}

// SAFETY: a sink writer is free-threaded (MF objects are agile); LuxCast uses each from one thread
// at a time anyway.
unsafe impl Send for Writer {}

impl Writer {
    /// The recording: NV12 `w` × `h` frames in, H.264 out (`bitrate` bit/s, a key frame every second,
    /// no B-frames), fragmented MP4.
    pub fn video(path: &Path, w: u32, h: u32, fps: u32, bitrate: u32) -> Result<Writer, String> {
        startup()?;
        let attrs = attributes(4)?;
        // SAFETY: COM calls with live objects; the strings outlive them.
        unsafe {
            attrs.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1).map_err(|e| e.to_string())?;
            attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_FMPEG4).map_err(|e| e.to_string())?;
            let sink = MFCreateSinkWriterFromURL(&HSTRING::from(path.as_os_str()), None, &attrs).map_err(|e| format!("MP4: {e}"))?;
            let out = h264_type(w, h, fps, bitrate).map_err(|e| e.to_string())?;
            let video = sink.AddStream(&out).map_err(|e| format!("H.264: {e}"))?;
            let input = nv12_type(w, h, fps).map_err(|e| e.to_string())?;
            let params = attributes(4)?;
            // unconstrained VBR around the bitrate, one key frame a second (quick seeking in the editor)
            let _ = params.SetUINT32(&CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_UnconstrainedVBR.0 as u32);
            let _ = params.SetUINT32(&CODECAPI_AVEncMPVGOPSize, fps);
            let _ = params.SetUINT32(&CODECAPI_AVEncMPVDefaultBPictureCount, 0);
            sink.SetInputMediaType(video, &input, &params).map_err(|e| format!("H.264 {w}×{h}: {e}"))?;
            sink.BeginWriting().map_err(|e| format!("MP4: {e}"))?;
            let (encoder, hardware) = encoder_of(&sink, video);
            Ok(Writer { sink, video, audio: None, encoder, hardware })
        }
    }

    /// The export: H.264 `w` × `h` from the page (Annex B, written as it is; `seq` its SPS and PPS)
    /// and, with `audio`, 16-bit PCM at `rate` Hz stereo encoded to AAC. A plain MP4.
    pub fn export(path: &Path, w: u32, h: u32, fps: u32, audio: Option<u32>, seq: Option<&[u8]>) -> Result<Writer, String> {
        startup()?;
        let attrs = attributes(4)?;
        // SAFETY: COM calls with live objects; the strings outlive them.
        unsafe {
            attrs.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1).map_err(|e| e.to_string())?;
            // the page sends frames as fast as it draws them; the writer never makes it wait
            attrs.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1).map_err(|e| e.to_string())?;
            attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4).map_err(|e| e.to_string())?;
            // (the index is moved to the front afterwards by faststart.rs: MF's own way of doing it
            // breaks the file)
            let sink = MFCreateSinkWriterFromURL(&HSTRING::from(path.as_os_str()), None, &attrs).map_err(|e| format!("MP4: {e}"))?;
            let t = h264_type(w, h, fps, 0).map_err(|e| e.to_string())?;
            if let Some(seq) = seq.filter(|s| !s.is_empty()) {
                t.SetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, seq).map_err(|e| e.to_string())?;
            }
            let video = sink.AddStream(&t).map_err(|e| format!("H.264: {e}"))?;
            sink.SetInputMediaType(video, &t, None).map_err(|e| format!("H.264 {w}×{h}: {e}"))?;
            let audio = match audio {
                Some(rate) => {
                    let out = audio_type(true, rate, 2).map_err(|e| e.to_string())?;
                    let a = sink.AddStream(&out).map_err(|e| format!("AAC: {e}"))?;
                    let input = audio_type(false, rate, 2).map_err(|e| e.to_string())?;
                    sink.SetInputMediaType(a, &input, None).map_err(|e| format!("AAC: {e}"))?;
                    Some(a)
                }
                None => None,
            };
            sink.BeginWriting().map_err(|e| format!("MP4: {e}"))?;
            Ok(Writer { sink, video, audio, encoder: "passthrough".into(), hardware: false })
        }
    }

    /// One video sample: `bytes` (NV12 for a recording, Annex B H.264 for an export) at `time` for
    /// `duration` (100 ns units).
    pub fn video_sample(&self, bytes: &[u8], time: i64, duration: i64, key: bool) -> Result<(), String> {
        self.sample(self.video, bytes, time, duration, key)
    }

    /// Interleaved 16-bit stereo PCM at `time` (100 ns units).
    pub fn audio_sample(&self, pcm: &[i16], time: i64, duration: i64) -> Result<(), String> {
        let Some(a) = self.audio else { return Ok(()) };
        // SAFETY: an i16 slice seen as its bytes (same memory, no alignment needs for u8).
        let bytes = unsafe { std::slice::from_raw_parts(pcm.as_ptr().cast::<u8>(), std::mem::size_of_val(pcm)) };
        self.sample(a, bytes, time, duration, false)
    }

    fn sample(&self, stream: u32, bytes: &[u8], time: i64, duration: i64, key: bool) -> Result<(), String> {
        // SAFETY: the buffer is locked only while copying into it, within its length.
        unsafe {
            let buf = MFCreateMemoryBuffer(bytes.len() as u32).map_err(|e| e.to_string())?;
            let mut ptr = std::ptr::null_mut();
            buf.Lock(&mut ptr, None, None).map_err(|e| e.to_string())?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
            buf.Unlock().map_err(|e| e.to_string())?;
            buf.SetCurrentLength(bytes.len() as u32).map_err(|e| e.to_string())?;
            let s = MFCreateSample().map_err(|e| e.to_string())?;
            s.AddBuffer(&buf).map_err(|e| e.to_string())?;
            s.SetSampleTime(time).map_err(|e| e.to_string())?;
            s.SetSampleDuration(duration).map_err(|e| e.to_string())?;
            if key {
                let _ = s.SetUINT32(&MFSampleExtension_CleanPoint, 1);
            }
            self.sink.WriteSample(stream, &s).map_err(|e| format!("MP4 sample: {e}"))
        }
    }

    /// Writes what is left and closes the file.
    pub fn finish(self) -> Result<(), String> {
        // SAFETY: a plain call on a live writer.
        unsafe { self.sink.Finalize() }.map_err(|e| format!("MP4 end: {e}"))
    }
}

/// The video encoder the sink writer loaded for `stream`: its name and whether it is the video card's.
fn encoder_of(sink: &IMFSinkWriter, stream: u32) -> (String, bool) {
    let Ok(ex) = sink.cast::<IMFSinkWriterEx>() else {
        return (String::new(), false);
    };
    for i in 0..8 {
        let mut cat = GUID::zeroed();
        let mut t: Option<IMFTransform> = None;
        // SAFETY: out pointers to locals.
        if unsafe { ex.GetTransformForStream(stream, i, Some(&mut cat), &mut t) }.is_err() {
            break;
        }
        if cat != MFT_CATEGORY_VIDEO_ENCODER {
            continue;
        }
        let Some(t) = t else { continue };
        // SAFETY: attribute reads on a live transform; the string is freed after copying.
        unsafe {
            let Ok(a) = t.GetAttributes() else {
                return ("H.264".into(), false);
            };
            let hardware = a.GetStringLength(&MFT_ENUM_HARDWARE_URL_Attribute).is_ok();
            let mut name = String::from("H.264");
            let mut p = windows::core::PWSTR::null();
            let mut len = 0u32;
            if a.GetAllocatedString(&MFT_FRIENDLY_NAME_Attribute, &mut p, &mut len).is_ok() {
                name = p.to_string().unwrap_or(name);
                windows::Win32::System::Com::CoTaskMemFree(Some(p.0 as *const _));
            }
            return (name, hardware);
        }
    }
    ("H.264".into(), false)
}
