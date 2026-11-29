//! The sound: what the PC plays (WASAPI loopback) and the microphone, each into its own WAV (48 kHz,
//! stereo, 16-bit), so the editor sets their volumes apart. Windows converts whatever the devices use
//! to that format. Every packet carries the performance-counter time it was heard at; the file follows
//! the recording clock: silence where the PC was quiet, nothing from a pause, and a drifting device is
//! pulled back.

use std::io::{Seek, SeekFrom, Write};
use std::path::Path;

/// The rate and channels of every WAV LuxCast writes.
pub const RATE: u32 = 48_000;
pub const CHANNELS: u16 = 2;

/// A 16-bit PCM WAV, its sizes filled in at the end.
pub struct Wav {
    file: std::io::BufWriter<std::fs::File>,
    channels: u16,
    rate: u32,
    pub frames: u64,
}

impl Wav {
    pub fn create(path: &Path, channels: u16, rate: u32) -> std::io::Result<Self> {
        let mut file = std::io::BufWriter::with_capacity(256 * 1024, std::fs::File::create(path)?);
        file.write_all(&wav_header(channels, rate, 0))?;
        Ok(Self { file, channels, rate, frames: 0 })
    }

    /// Interleaved f32 samples, `channels` per frame.
    pub fn write(&mut self, samples: &[f32]) -> std::io::Result<()> {
        let mut buf = Vec::with_capacity(samples.len() * 2);
        for s in samples {
            buf.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
        }
        self.frames += (samples.len() / usize::from(self.channels.max(1))) as u64;
        self.file.write_all(&buf)
    }

    pub fn silence(&mut self, frames: u64) -> std::io::Result<()> {
        let n = (frames * u64::from(self.channels)) as usize * 2;
        self.frames += frames;
        let zeros = [0u8; 4096];
        let mut left = n;
        while left > 0 {
            let k = left.min(zeros.len());
            self.file.write_all(&zeros[..k])?;
            left -= k;
        }
        Ok(())
    }

    pub fn finish(mut self) -> std::io::Result<()> {
        let bytes = self.frames * u64::from(self.channels) * 2;
        self.file.flush()?;
        let mut f = self.file.into_inner().map_err(|e| e.into_error())?;
        f.seek(SeekFrom::Start(0))?;
        f.write_all(&wav_header(self.channels, self.rate, bytes.min(u64::from(u32::MAX - 36)) as u32))?;
        f.flush()
    }
}

pub fn wav_header(channels: u16, rate: u32, data: u32) -> [u8; 44] {
    let mut h = [0u8; 44];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&(36 + data).to_le_bytes());
    h[8..12].copy_from_slice(b"WAVE");
    h[12..16].copy_from_slice(b"fmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&channels.to_le_bytes());
    h[24..28].copy_from_slice(&rate.to_le_bytes());
    h[28..32].copy_from_slice(&(rate * u32::from(channels) * 2).to_le_bytes());
    h[32..34].copy_from_slice(&(channels * 2).to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&data.to_le_bytes());
    h
}

/// What to do with a packet that should start at frame `expected` when `written` frames are in the
/// file: pad silence first, drop its first frames, or write it as it is. Small differences (the
/// device's own jitter) are left alone.
#[derive(Debug, PartialEq, Eq)]
pub enum Fit {
    Pad(u64),
    Drop(u64),
    AsIs,
}

pub fn fit(expected: i64, written: u64) -> Fit {
    let diff = expected - written as i64;
    let tolerance_late = i64::from(RATE) / 100; // 10 ms
    let tolerance_early = i64::from(RATE) / 20; // 50 ms
    if diff > tolerance_late {
        Fit::Pad(diff as u64)
    } else if diff < -tolerance_early {
        Fit::Drop((-diff) as u64)
    } else {
        Fit::AsIs
    }
}

/// A microphone Windows has: its id (for the settings) and its name.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub default: bool,
}

#[cfg(windows)]
pub use imp::{capture, microphones};

#[cfg(not(windows))]
pub fn microphones() -> Vec<Device> {
    Vec::new()
}

#[cfg(windows)]
mod imp {
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::Media::Multimedia::WAVE_FORMAT_IEEE_FLOAT;
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, STGM_READ};
    use windows::core::HSTRING;

    use super::{CHANNELS, Device, Fit, RATE, Wav, fit};
    use crate::capture::clock::{RecClock, hns_to_qpc, qpc};

    fn enumerator() -> windows::core::Result<IMMDeviceEnumerator> {
        // SAFETY: COM on the calling thread (joined below by each caller).
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        }
    }

    /// The microphones, the default one marked.
    pub fn microphones() -> Vec<Device> {
        let run = || -> windows::core::Result<Vec<Device>> {
            let e = enumerator()?;
            // SAFETY: COM calls on live objects; strings are copied and freed.
            unsafe {
                let default_id = e.GetDefaultAudioEndpoint(eCapture, eConsole).and_then(|d| d.GetId()).map(|p| {
                    let s = p.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(p.0 as *const _));
                    s
                });
                let list = e.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
                let mut out = Vec::new();
                for i in 0..list.GetCount()? {
                    let d = list.Item(i)?;
                    let p = d.GetId()?;
                    let id = p.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(p.0 as *const _));
                    let name = d
                        .OpenPropertyStore(STGM_READ)
                        .and_then(|store| store.GetValue(&PKEY_Device_FriendlyName))
                        .and_then(|v| PropVariantToStringAlloc(&v))
                        .map(|p| {
                            let s = p.to_string().unwrap_or_default();
                            CoTaskMemFree(Some(p.0 as *const _));
                            s
                        })
                        .unwrap_or_else(|_| id.clone());
                    out.push(Device { default: default_id.as_ref().is_ok_and(|d| *d == id), id, name });
                }
                Ok(out)
            }
        };
        // on a thread of its own: COM's apartment stays out of the caller's way
        std::thread::spawn(move || {
            run().unwrap_or_else(|err| {
                log::warn!("audio: cannot list the microphones: {err}");
                Vec::new()
            })
        })
        .join()
        .unwrap_or_default()
    }

    /// Writes `path` until `stop`: the loopback of the default output, or the microphone `mic`
    /// (an endpoint id; empty = the default one). Returns the frames written.
    pub fn capture(path: &Path, loopback: bool, mic: &str, clock: &RecClock, stop: &AtomicBool) -> Result<u64, String> {
        let e = enumerator().map_err(|e| e.to_string())?;
        // SAFETY: COM on this thread; the buffers are read only between GetBuffer and ReleaseBuffer,
        // within the frame count Windows gives.
        unsafe {
            let device = if loopback {
                e.GetDefaultAudioEndpoint(eRender, eConsole)
            } else if mic.is_empty() {
                e.GetDefaultAudioEndpoint(eCapture, eConsole)
            } else {
                e.GetDevice(&HSTRING::from(mic)).or_else(|_| e.GetDefaultAudioEndpoint(eCapture, eConsole))
            }
            .map_err(|e| format!("no device: {e}"))?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
            let block = CHANNELS * 4;
            let format = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16,
                nChannels: CHANNELS,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * u32::from(block),
                nBlockAlign: block,
                wBitsPerSample: 32,
                cbSize: 0,
            };
            let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            if loopback {
                flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
            }
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format, None).map_err(|e| format!("cannot open: {e}"))?;
            let cap: IAudioCaptureClient = client.GetService().map_err(|e| e.to_string())?;
            let mut wav = Wav::create(path, CHANNELS, RATE).map_err(|e| e.to_string())?;
            client.Start().map_err(|e| e.to_string())?;
            let ch = usize::from(CHANNELS);
            let per_us = f64::from(RATE) / 1_000_000.0;
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
                loop {
                    let packet = cap.GetNextPacketSize().map_err(|e| e.to_string())?;
                    if packet == 0 {
                        break;
                    }
                    let mut data = std::ptr::null_mut();
                    let mut frames = 0u32;
                    let mut fl = 0u32;
                    let mut qpc_hns = 0u64;
                    cap.GetBuffer(&mut data, &mut frames, &mut fl, None, Some(&mut qpc_hns)).map_err(|e| e.to_string())?;
                    let heard = if qpc_hns > 0 { hns_to_qpc(qpc_hns as i64) } else { qpc() };
                    if let Some(at) = clock.rec_us(heard) {
                        let expected = (at as f64 * per_us) as i64;
                        let mut skip = 0usize;
                        match fit(expected, wav.frames) {
                            Fit::Pad(n) => wav.silence(n).map_err(|e| e.to_string())?,
                            Fit::Drop(n) => skip = (n as usize).min(frames as usize),
                            Fit::AsIs => {}
                        }
                        let n = frames as usize - skip;
                        if n > 0 {
                            if fl & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null() {
                                wav.silence(n as u64).map_err(|e| e.to_string())?;
                            } else {
                                let all = std::slice::from_raw_parts(data as *const f32, frames as usize * ch);
                                wav.write(&all[skip * ch..]).map_err(|e| e.to_string())?;
                            }
                        }
                    }
                    let _ = cap.ReleaseBuffer(frames);
                }
                // loopback gives nothing while the PC is quiet: silence up to 100 ms behind now
                if clock.started() && !clock.is_paused() {
                    let behind = ((clock.now_us() - 100_000).max(0) as f64 * per_us) as u64;
                    if behind > wav.frames + u64::from(RATE) / 10 {
                        wav.silence(behind - wav.frames).map_err(|e| e.to_string())?;
                    }
                }
            }
            let _ = client.Stop();
            // up to the recording's end
            let end = (clock.now_us() as f64 * per_us) as u64;
            if end > wav.frames {
                let _ = wav.silence(end - wav.frames);
            }
            let frames = wav.frames;
            wav.finish().map_err(|e| e.to_string())?;
            Ok(frames)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_describes_16_bit_pcm() {
        let h = wav_header(2, 48_000, 400);
        assert_eq!(&h[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(h[4..8].try_into().unwrap()), 436);
        assert_eq!(u16::from_le_bytes(h[22..24].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(h[28..32].try_into().unwrap()), 192_000);
        assert_eq!(u32::from_le_bytes(h[40..44].try_into().unwrap()), 400);
    }

    #[test]
    fn wav_file_sizes_are_filled_in() {
        let dir = std::env::temp_dir().join(format!("luxcast-wav-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.wav");
        let mut w = Wav::create(&p, 2, 8000).unwrap();
        w.write(&[0.5, -0.5, 1.0, -1.0]).unwrap();
        w.silence(3000).unwrap();
        w.finish().unwrap();
        let b = std::fs::read(&p).unwrap();
        assert_eq!(b.len(), 44 + (2 + 3000) * 4);
        assert_eq!(u32::from_le_bytes(b[40..44].try_into().unwrap()), (2 + 3000) * 4);
        assert_eq!(i16::from_le_bytes(b[48..50].try_into().unwrap()), 32767);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packets_line_up_with_the_clock() {
        assert_eq!(fit(1000, 1000), Fit::AsIs);
        assert_eq!(fit(1300, 1000), Fit::AsIs, "a few ms late is jitter");
        assert_eq!(fit(48_000, 0), Fit::Pad(48_000), "a second of quiet before it");
        assert_eq!(fit(1000, 2000), Fit::AsIs, "a little early is jitter too");
        assert_eq!(fit(1000, 10_000), Fit::Drop(9000), "a drifting device is pulled back");
    }
}
