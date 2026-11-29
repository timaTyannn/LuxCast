//! A recording: the picture ([`video`]), the sound ([`audio`]) and the cursor ([`cursor`]), each on
//! its own thread, on one clock ([`clock`]). It leaves a folder:
//!
//! - `screen.mp4`: the picture (H.264, fragmented MP4, no cursor, no sound);
//! - `system.wav`, `mic.wav`: the sound, 48 kHz stereo, each from the recording's first frame;
//! - `cursor.json` and `cursor-<n>.png`: the cursor's moves, clicks and shapes;
//! - `thumb.png`: a frame a second in, 320 px wide;
//! - `meta.json`: what the recording is (size, length, sound, encoder).

pub mod audio;
pub mod camera;
pub mod clock;
pub mod cursor;
#[cfg(windows)]
pub mod mf;
pub mod nv12;
#[cfg(windows)]
pub mod video;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// A PNG of straight RGBA pixels.
pub fn write_png(path: &Path, rgba: &[u8], w: u32, h: u32) -> Result<(), String> {
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    let mut enc = png::Encoder::new(std::io::BufWriter::new(file), w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    let mut wr = enc.write_header().map_err(|e| e.to_string())?;
    wr.write_image_data(rgba).map_err(|e| e.to_string())?;
    wr.finish().map_err(|e| e.to_string())
}

/// `meta.json`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Meta {
    pub id: String,
    pub name: String,
    /// Unix ms.
    pub created: u64,
    /// `area` | `window` | `screen`.
    pub source: String,
    pub w: u32,
    pub h: u32,
    pub fps: u32,
    pub duration_ms: u64,
    pub system_audio: bool,
    pub mic: bool,
    /// The camera recorded beside it (`camera.mp4`), and the recording time its picture starts at.
    pub camera: bool,
    pub camera_start_ms: f64,
    pub encoder: String,
    pub hardware: bool,
    pub frames: u64,
    pub dropped: u64,
}

/// What to record.
#[derive(Clone, Debug)]
pub struct Request {
    pub id: String,
    pub name: String,
    pub dir: PathBuf,
    /// `area` | `window` | `screen`.
    pub kind: String,
    #[cfg(windows)]
    pub source: video::Source,
    /// The screen point that is the recording's pixel (0, 0) (for the cursor).
    pub origin: (i32, i32),
    pub fps: u32,
    pub system_audio: bool,
    /// The microphone (an endpoint id, empty = the default one), or none.
    pub mic: Option<String>,
    /// The camera (a device id, empty = the first one), or none.
    pub camera: Option<String>,
    /// Shortcuts and special keys logged for «keys on screen».
    pub keys: bool,
}

/// What a recording tells the app while it goes.
#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    /// A line without red: «the microphone did not open, recording without it».
    Warn(String),
    /// The picture stopped: what was recorded is kept, the recording ends.
    Broken(String),
}

#[cfg(windows)]
pub use imp::Recorder;

#[cfg(windows)]
mod imp {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{RecvTimeoutError, channel};
    use std::thread::JoinHandle;
    use std::time::{Duration, Instant};

    use super::clock::{RecClock, qpc};
    use super::{Meta, Request, Status, audio, camera, cursor, video};

    pub struct Recorder {
        req: Request,
        clock: Arc<RecClock>,
        stop: Arc<AtomicBool>,
        created: u64,
        size: (u32, u32),
        video: Option<JoinHandle<video::Summary>>,
        sounds: Vec<(&'static str, JoinHandle<Result<u64, String>>)>,
        cursor: Option<JoinHandle<cursor::Log>>,
        camera: Option<JoinHandle<Result<camera::Summary, String>>>,
    }

    impl Recorder {
        /// Starts the threads and waits for the first frame (up to 6 s). `on_status` hears warnings and
        /// a broken picture later on.
        pub fn start(req: Request, on_status: impl Fn(Status) + Send + Sync + 'static) -> Result<Recorder, String> {
            std::fs::create_dir_all(&req.dir).map_err(|e| format!("folder: {e}"))?;
            let on_status = Arc::new(on_status);
            let clock = Arc::new(RecClock::default());
            let stop = Arc::new(AtomicBool::new(false));
            let created = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
            // the sound first: its threads take a moment to open the devices, and drop what they hear
            // before the first frame
            let mut sounds = Vec::new();
            let mut sound = |name: &'static str, loopback: bool, mic: String| {
                let (clock, stop, path, status) = (Arc::clone(&clock), Arc::clone(&stop), req.dir.join(format!("{name}.wav")), Arc::clone(&on_status));
                let handle = std::thread::Builder::new().name(format!("luxcast-{name}")).spawn(move || {
                    let r = audio::capture(&path, loopback, &mic, &clock, &stop);
                    if let Err(err) = &r {
                        log::warn!("audio {name}: {err}");
                        let _ = std::fs::remove_file(&path);
                        status(Status::Warn(if loopback {
                            crate::i18n::t("Звук ПК не записывается", "The PC's sound is not recorded").into()
                        } else {
                            crate::i18n::t("Микрофон не открылся, записываю без него", "The microphone did not open; recording without it").into()
                        }));
                    }
                    r
                });
                if let Ok(h) = handle {
                    sounds.push((name, h));
                }
            };
            if req.system_audio {
                sound("system", true, String::new());
            }
            if let Some(mic) = req.mic.clone() {
                sound("mic", false, mic);
            }
            // the camera: it takes a moment to open too; its frames count from the screen's first one
            let camera = req.camera.clone().and_then(|device| {
                let (clock, stop, path, status) = (Arc::clone(&clock), Arc::clone(&stop), req.dir.join("camera.mp4"), Arc::clone(&on_status));
                std::thread::Builder::new()
                    .name("luxcast-camera".into())
                    .spawn(move || {
                        let r = camera::run(&path, &device, &clock, &stop);
                        if let Err(err) = &r {
                            log::warn!("camera: {err}");
                            let _ = std::fs::remove_file(&path);
                            status(Status::Warn(crate::i18n::t("Камера не открылась, записываю без неё", "The camera did not open; recording without it").into()));
                        }
                        r
                    })
                    .ok()
            });
            // the picture
            let (tx, rx) = channel::<video::Event>();
            let opts = video::Options { source: req.source, fps: req.fps, out: req.dir.join("screen.mp4"), thumb: req.dir.join("thumb.png") };
            let (vclock, vstop) = (Arc::clone(&clock), Arc::clone(&stop));
            let vstatus = Arc::clone(&on_status);
            let video = std::thread::Builder::new()
                .name("luxcast-video".into())
                .spawn(move || {
                    let started = AtomicBool::new(false);
                    video::run(opts, vclock, vstop, |ev| {
                        if matches!(ev, video::Event::Started { .. }) {
                            started.store(true, Ordering::SeqCst);
                        } else if let video::Event::Failed(err) = &ev
                            && started.load(Ordering::SeqCst)
                        {
                            vstatus(Status::Broken(err.clone()));
                        }
                        let _ = tx.send(ev);
                    })
                })
                .map_err(|e| e.to_string())?;
            let mut rec = Recorder { req, clock, stop, created, size: (0, 0), video: Some(video), sounds, cursor: None, camera };
            let deadline = Instant::now() + Duration::from_secs(6);
            match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(video::Event::Started { w, h, scale, encoder, hardware }) => {
                    log::info!("recording {}: {w}×{h} with {encoder}{}", rec.req.id, if hardware { " (hardware)" } else { "" });
                    rec.size = (w, h);
                    let frame = cursor::Frame { left: rec.req.origin.0, top: rec.req.origin.1, scale: scale as i32 };
                    let hwnd = match rec.req.source {
                        video::Source::Window { hwnd } => Some(hwnd),
                        video::Source::Monitor { .. } => None,
                    };
                    let (dir, cclock, cstop) = (rec.req.dir.clone(), Arc::clone(&rec.clock), Arc::clone(&rec.stop));
                    let size = rec.size;
                    let keys = rec.req.keys;
                    rec.cursor = std::thread::Builder::new().name("luxcast-cursor".into()).spawn(move || cursor::run(&dir, frame, hwnd, size, cclock, cstop, keys)).ok();
                    Ok(rec)
                }
                Ok(video::Event::Failed(err)) => {
                    rec.abort();
                    Err(err)
                }
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => {
                    rec.abort();
                    Err(crate::i18n::t("Картинка не пошла: Windows не отдал кадр", "No picture: Windows gave no frame").into())
                }
            }
        }

        pub fn pause(&self) {
            self.clock.pause(qpc());
        }

        pub fn resume(&self) {
            self.clock.resume(qpc());
        }

        /// Recorded so far (pauses left out), ms.
        pub fn elapsed_ms(&self) -> u64 {
            (self.clock.now_us() / 1000).max(0) as u64
        }

        fn halt(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            cursor::wake();
        }

        /// Stops everything and throws the folder away (a recording that never started).
        fn abort(&mut self) {
            self.halt();
            if let Some(v) = self.video.take() {
                let _ = v.join();
            }
            for (_, h) in self.sounds.drain(..) {
                let _ = h.join();
            }
            if let Some(c) = self.cursor.take() {
                let _ = c.join();
            }
            if let Some(c) = self.camera.take() {
                let _ = c.join();
            }
            let _ = std::fs::remove_dir_all(&self.req.dir);
        }

        /// Ends the recording: the files are closed and `cursor.json`, `meta.json` written.
        pub fn stop(mut self) -> Result<Meta, String> {
            let duration_ms = self.elapsed_ms();
            self.halt();
            let summary = self.video.take().map(|v| v.join().unwrap_or_default()).unwrap_or_default();
            let mut sound = (false, false);
            for (name, h) in self.sounds.drain(..) {
                let ok = matches!(h.join(), Ok(Ok(frames)) if frames > 0);
                if name == "system" {
                    sound.0 = ok;
                } else {
                    sound.1 = ok;
                }
            }
            if let Some(c) = self.cursor.take() {
                let log = c.join().unwrap_or_default();
                let text = serde_json::to_string(&log).map_err(|e| e.to_string())?;
                std::fs::write(self.req.dir.join("cursor.json"), text).map_err(|e| e.to_string())?;
            }
            let cam = match self.camera.take().map(|c| c.join()) {
                Some(Ok(Ok(s))) if s.frames > 0 => Some(s),
                Some(_) => {
                    let _ = std::fs::remove_file(self.req.dir.join("camera.mp4"));
                    None
                }
                None => None,
            };
            if summary.frames == 0 {
                return Err(crate::i18n::t("Запись пустая", "The recording is empty").into());
            }
            let fps = if summary.fps > 0 { summary.fps } else { self.req.fps };
            let meta = Meta {
                id: self.req.id.clone(),
                name: self.req.name.clone(),
                created: self.created,
                source: self.req.kind.clone(),
                w: self.size.0,
                h: self.size.1,
                fps,
                duration_ms: duration_ms.max(summary.frames * 1000 / u64::from(fps.max(1))),
                system_audio: sound.0,
                mic: sound.1,
                camera: cam.is_some(),
                camera_start_ms: cam.as_ref().map_or(0.0, |c| c.start_us as f64 / 1000.0),
                encoder: summary.encoder,
                hardware: summary.hardware,
                frames: summary.frames,
                dropped: summary.dropped,
            };
            let text = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
            std::fs::write(self.req.dir.join("meta.json"), text).map_err(|e| e.to_string())?;
            Ok(meta)
        }
    }

    impl Drop for Recorder {
        fn drop(&mut self) {
            // dropped without stop(): the threads still end
            self.halt();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_round_trip() {
        let dir = std::env::temp_dir().join(format!("luxcast-png-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.png");
        write_png(&p, &[255, 0, 0, 255, 0, 255, 0, 128], 2, 1).unwrap();
        let b = std::fs::read(&p).unwrap();
        assert_eq!(&b[1..4], b"PNG");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn meta_reads_partial_files() {
        let m: Meta = serde_json::from_str(r#"{"id": "1", "w": 640}"#).unwrap();
        assert_eq!((m.id.as_str(), m.w, m.fps), ("1", 640, 0));
    }
}

/// A real recording: 2.5 s of a small corner of the main screen with the PC's sound, into a temp
/// folder that is thrown away afterwards. Nothing shows on the screen (Windows 11 draws no capture
/// frame with `IsBorderRequired(false)`). Run on its own: `cargo test real_capture -- --ignored`.
#[cfg(all(test, windows))]
mod real {
    use super::*;

    #[test]
    #[ignore = "records the screen and the PC's sound for 2.5 s"]
    fn real_capture() {
        record_for(Some([0, 0, 640, 360]));
    }

    /// The whole main screen, to see the encoder and the conversion keep up (`--release`).
    #[test]
    #[ignore = "records the whole screen for 2.5 s"]
    fn real_capture_full() {
        record_for(None);
    }

    /// A window: the taskbar (always there, nothing private in it).
    #[test]
    #[ignore = "records the taskbar for 2.5 s"]
    fn real_capture_window() {
        use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
        // SAFETY: a plain query.
        let hwnd = unsafe { FindWindowW(windows::core::w!("Shell_TrayWnd"), None) }.expect("the taskbar");
        record_source(video::Source::Window { hwnd: hwnd.0 as isize }, "window", None);
    }

    fn record_for(crop: Option<[u32; 4]>) {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
        // SAFETY: a plain query.
        let monitor = unsafe { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) };
        record_source(video::Source::Monitor { monitor: monitor.0 as isize, crop }, "area", crop);
    }

    fn record_source(source: video::Source, kind: &str, crop: Option<[u32; 4]>) {
        let _ = crate::i18n::current();
        let dir = std::env::temp_dir().join(format!("luxcast-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let req = Request { id: "test".into(), name: "test".into(), dir: dir.clone(), kind: kind.into(), source, origin: (0, 0), fps: 60, system_audio: true, mic: None, camera: None, keys: false };
        let warnings = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let w2 = std::sync::Arc::clone(&warnings);
        let started = std::time::Instant::now();
        let rec = Recorder::start(req, move |s| w2.lock().unwrap().push(s)).expect("the recording starts");
        let first = started.elapsed();
        std::thread::sleep(std::time::Duration::from_millis(1200));
        rec.pause();
        std::thread::sleep(std::time::Duration::from_millis(500));
        rec.resume();
        std::thread::sleep(std::time::Duration::from_millis(1300));
        let meta = rec.stop().expect("the recording stops");
        eprintln!("first frame after {first:?}; meta {meta:?}; warnings {:?}", warnings.lock().unwrap());
        if crop.is_some() {
            assert_eq!((meta.w, meta.h), (640, 360));
        }
        assert!((2300..=2800).contains(&meta.duration_ms), "2.5 s without the pause: {}", meta.duration_ms);
        assert!(meta.frames >= 130 && meta.frames <= 170, "about 150 frames: {}", meta.frames);
        let mp4 = std::fs::read(dir.join("screen.mp4")).unwrap();
        assert_eq!(&mp4[4..8], b"ftyp");
        assert!(mp4.windows(4).any(|w| w == b"moof"), "fragmented");
        let wav = std::fs::metadata(dir.join("system.wav")).map(|m| m.len()).unwrap_or(0);
        if meta.system_audio {
            let secs = (wav - 44) as f64 / 192_000.0;
            assert!((secs * 1000.0 - meta.duration_ms as f64).abs() < 150.0, "the sound is as long as the picture: {secs} s");
        }
        let cursor: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("cursor.json")).unwrap()).unwrap();
        assert_eq!(cursor["w"], meta.w);
        assert!(cursor["shapes"].as_array().is_some_and(|s| !s.is_empty()), "the cursor's shape is known");
        assert!(dir.join("thumb.png").exists());
        eprintln!("mp4 {} bytes, wav {} bytes, cursor {} moves, {} kinds", mp4.len(), wav, cursor["moves"].as_array().map_or(0, |m| m.len()), cursor["kinds"].as_array().map_or(0, |k| k.len()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Windows 11 lets the capture go without its yellow frame; nothing is captured here (no StartCapture).
#[cfg(all(test, windows))]
mod frame_check {
    #[test]
    fn no_yellow_frame() {
        use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem};
        use windows::Graphics::DirectX::DirectXPixelFormat;
        use windows::Win32::Foundation::POINT;
        use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
        use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
        // SAFETY: plain queries and COM calls on objects made here.
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            let monitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
            let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().unwrap();
            let item: GraphicsCaptureItem = interop.CreateForMonitor(monitor).unwrap();
            let device = super::video::test_device();
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, item.Size().unwrap()).unwrap();
            let session = pool.CreateCaptureSession(&item).unwrap();
            let set = session.SetIsBorderRequired(false);
            let now = session.IsBorderRequired();
            eprintln!("border: set {set:?}, now {now:?}");
            assert_eq!(now.ok(), Some(false), "the yellow frame stays off");
            let _ = session.Close();
            let _ = pool.Close();
        }
    }
}
