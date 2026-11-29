//! The picture: Windows Graphics Capture of a monitor or a window (the cursor left out, no yellow
//! frame where Windows allows it), cut to the area, turned into NV12 and handed to Media Foundation's
//! H.264 encoder at a fixed frame rate. A still screen repeats its last frame, so the file has every
//! frame of every second (the editor steps by frames and the sound lines up by time).

#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::core::Interface;

use super::clock::{RecClock, qpc};
use super::mf::Writer;
use super::nv12;

/// What to record.
#[derive(Clone, Copy, Debug)]
pub enum Source {
    /// A monitor (HMONITOR), all of it or `crop` (px inside the monitor: x, y, w, h).
    Monitor { monitor: isize, crop: Option<[u32; 4]> },
    /// A window (HWND): it is followed wherever it goes, and seen even when covered.
    Window { hwnd: isize },
}

pub struct Options {
    pub source: Source,
    pub fps: u32,
    pub out: PathBuf,
    /// Where the thumbnail goes (a PNG, 320 px wide), taken a second in.
    pub thumb: PathBuf,
}

/// What the picture's thread reports.
#[derive(Debug)]
pub enum Event {
    /// The first frame is in: recording time starts. The frame's size and the encoder.
    Started { w: u32, h: u32, scale: u32, encoder: String, hardware: bool },
    /// The thread ended with an error (before or during the recording).
    Failed(String),
}

#[derive(Debug, Default, Clone)]
pub struct Summary {
    pub w: u32,
    pub h: u32,
    pub frames: u64,
    /// Frames that were late and dropped (the encoder could not keep up).
    pub dropped: u64,
    pub encoder: String,
    pub hardware: bool,
}

/// H.264 (High, level 5.2) carries at most 4096 px a side and 36 864 macroblocks a frame; past that the
/// picture is halved. Sizes are made even.
pub fn frame_size(cw: u32, ch: u32) -> (u32, u32, u32) {
    let fits = |w: u32, h: u32| w <= 4096 && h <= 4096 && w.div_ceil(16) * h.div_ceil(16) <= 36_864;
    let scale = if fits(cw, ch) { 1 } else { 2 };
    let (w, h) = (cw / scale, ch / scale);
    ((w / 2 * 2).max(2), (h / 2 * 2).max(2), scale)
}

/// About 0.15 bit per pixel per frame: 18.7 Mbit/s at 1080p60; within 4 and 80 Mbit/s.
pub fn bitrate(w: u32, h: u32, fps: u32) -> u32 {
    let b = u64::from(w) * u64::from(h) * u64::from(fps) * 15 / 100;
    b.clamp(4_000_000, 80_000_000) as u32
}

fn d3d() -> Result<(ID3D11Device, ID3D11DeviceContext, IDirect3DDevice), String> {
    let mut device = None;
    let mut context = None;
    // SAFETY: out pointers to locals; the device is created on the default adapter (WGC copies across
    // adapters itself).
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            Some(&[D3D_FEATURE_LEVEL_11_0]),
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .map_err(|e| format!("Direct3D 11: {e}"))?;
        let device: ID3D11Device = device.ok_or("no Direct3D device")?;
        let context = context.ok_or("no Direct3D context")?;
        let dxgi: IDXGIDevice = device.cast().map_err(|e| e.to_string())?;
        let rt: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi).and_then(|i| i.cast()).map_err(|e| format!("WinRT Direct3D: {e}"))?;
        Ok((device, context, rt))
    }
}

fn item_of(source: Source) -> Result<GraphicsCaptureItem, String> {
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().map_err(|e| format!("Graphics Capture: {e}"))?;
    // SAFETY: handles given by the picker; a gone one makes the call fail.
    unsafe {
        match source {
            Source::Monitor { monitor, .. } => interop.CreateForMonitor(HMONITOR(monitor as *mut _)),
            Source::Window { hwnd } => interop.CreateForWindow(HWND(hwnd as *mut _)),
        }
    }
    .map_err(|e| format!("Graphics Capture: {e}"))
}

fn staging(device: &ID3D11Device, w: u32, h: u32) -> Result<ID3D11Texture2D, String> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w,
        Height: h,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_STAGING,
        BindFlags: 0,
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        MiscFlags: 0,
    };
    let mut tex = None;
    // SAFETY: a plain texture description and an out pointer.
    unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex)) }.map_err(|e| format!("staging texture: {e}"))?;
    tex.ok_or_else(|| "no staging texture".into())
}

/// Records until `stop`, following `clock` (it starts it on the first frame, and stands still while
/// paused). Runs on its own thread; `report` hears the start and failures.
pub fn run(opts: Options, clock: Arc<RecClock>, stop: Arc<AtomicBool>, report: impl Fn(Event)) -> Summary {
    match record(&opts, &clock, &stop, &report) {
        Ok(s) => s,
        Err(err) => {
            log::warn!("video: {err}");
            report(Event::Failed(err));
            Summary::default()
        }
    }
}

fn record(opts: &Options, clock: &RecClock, stop: &AtomicBool, report: &impl Fn(Event)) -> Result<Summary, String> {
    // SAFETY: this thread joins the multithreaded apartment for WinRT and MF.
    let _ = unsafe { windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED) };
    if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
        return Err("Windows Graphics Capture is not supported here (Windows 10 1903+)".into());
    }
    let (device, context, rt) = d3d()?;
    let item = item_of(opts.source)?;
    let size = item.Size().map_err(|e| e.to_string())?;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&rt, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size).map_err(|e| format!("frame pool: {e}"))?;
    let session = pool.CreateCaptureSession(&item).map_err(|e| format!("capture session: {e}"))?;
    if let Err(err) = session.SetIsCursorCaptureEnabled(false) {
        // Windows before 2004 draws the cursor into the frames
        log::warn!("video: the cursor cannot be left out: {err}");
    }
    if let Err(err) = session.SetIsBorderRequired(false) {
        log::info!("video: Windows keeps its capture frame: {err}");
    }
    if matches!(opts.source, Source::Window { .. })
        && let Err(err) = session.SetIncludeSecondaryWindows(true)
    {
        log::debug!("video: menus of the window not included (before 24H2): {err}");
    }
    // the part of the item that is recorded
    let (cx, cy, cw, ch) = match opts.source {
        Source::Monitor { crop: Some([x, y, w, h]), .. } => {
            let x = x.min(size.Width as u32 - 2);
            let y = y.min(size.Height as u32 - 2);
            (x, y, w.min(size.Width as u32 - x), h.min(size.Height as u32 - y))
        }
        _ => (0, 0, size.Width as u32, size.Height as u32),
    };
    let (w, h, scale) = frame_size(cw, ch);
    let fps = opts.fps.clamp(1, 120);
    let writer = Writer::video(&opts.out, w, h, fps, bitrate(w, h, fps))?;
    log::info!("video: {}×{} ({cw}×{ch} at {cx},{cy}, scale 1/{scale}) {fps} fps, encoder «{}»{}", w, h, writer.encoder, if writer.hardware { " (hardware)" } else { "" });
    let tex = staging(&device, cw, ch)?;
    session.StartCapture().map_err(|e| format!("capture start: {e}"))?;

    let mut pool_size = size;
    let mut frame_buf = vec![16u8; nv12::size(w as usize, h as usize)];
    frame_buf[(w * h) as usize..].fill(128);
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    let slot = 1_000_000i64 / i64::from(fps);
    let hns = 10_000_000i64 / i64::from(fps);
    let mut next: i64 = 0;
    let mut have_frame = false;
    let mut started = false;
    let mut thumbed = false;
    let mut summary = Summary { w, h, encoder: writer.encoder.clone(), hardware: writer.hardware, ..Default::default() };
    let first_deadline = Instant::now() + Duration::from_secs(4);

    // takes the newest frame waiting, if any, into `frame_buf`
    let take = |pool_size: &mut SizeInt32, frame_buf: &mut Vec<u8>| -> Result<bool, String> {
        let mut newest = None;
        while let Ok(f) = pool.TryGetNextFrame() {
            if let Some(old) = newest.replace(f) {
                let _ = old.Close();
            }
        }
        let Some(frame) = newest else { return Ok(false) };
        let content = frame.ContentSize().map_err(|e| e.to_string())?;
        let surface = frame.Surface().map_err(|e| e.to_string())?;
        let access: IDirect3DDxgiInterfaceAccess = surface.cast().map_err(|e| e.to_string())?;
        // SAFETY: the frame's texture lives until the frame is closed below; the staging texture is
        // ours; the copy box lies inside both.
        unsafe {
            let src: ID3D11Texture2D = access.GetInterface().map_err(|e| e.to_string())?;
            let (avail_w, avail_h) = ((content.Width as u32).saturating_sub(cx), (content.Height as u32).saturating_sub(cy));
            let (bw, bh) = (avail_w.min(cw), avail_h.min(ch));
            if bw >= 2 && bh >= 2 {
                let b = D3D11_BOX { left: cx, top: cy, front: 0, right: cx + bw, bottom: cy + bh, back: 1 };
                context.CopySubresourceRegion(&tex, 0, 0, 0, 0, &src, 0, Some(&b));
                let mut m = D3D11_MAPPED_SUBRESOURCE::default();
                context.Map(&tex, 0, D3D11_MAP_READ, 0, Some(&mut m)).map_err(|e| format!("map: {e}"))?;
                let pitch = m.RowPitch as usize;
                let data = std::slice::from_raw_parts(m.pData as *const u8, pitch * ch as usize);
                let plan = nv12::Plan { pitch, cw: bw as usize, ch: bh as usize, w: w as usize, h: h as usize, scale: scale as usize };
                nv12::convert(data, plan, frame_buf, threads);
                context.Unmap(&tex, 0);
            }
        }
        let _ = frame.Close();
        // a window changed its size: the pool follows (the frame keeps its first size, the rest black)
        if content.Width != pool_size.Width || content.Height != pool_size.Height {
            if content.Width > 0 && content.Height > 0 {
                pool.Recreate(&rt, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, content).map_err(|e| e.to_string())?;
                *pool_size = content;
            }
        }
        Ok(true)
    };

    while !stop.load(Ordering::SeqCst) {
        if !started {
            // the first frame starts the recording's clock
            if take(&mut pool_size, &mut frame_buf)? {
                clock.start(qpc());
                started = true;
                have_frame = true;
                report(Event::Started { w, h, scale, encoder: writer.encoder.clone(), hardware: writer.hardware });
            } else if Instant::now() > first_deadline {
                let _ = session.Close();
                return Err("no picture from Windows Graphics Capture in 4 s".into());
            } else {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            }
        }
        if clock.is_paused() {
            // keep the newest picture for the moment it goes on
            let _ = take(&mut pool_size, &mut frame_buf);
            std::thread::sleep(Duration::from_millis(8));
            continue;
        }
        let now = clock.now_us();
        let due = next * slot;
        if now < due {
            let wait = (due - now).min(20_000);
            std::thread::sleep(Duration::from_micros(wait as u64));
            continue;
        }
        // late by more than a frame: the missed slots are dropped
        let behind = now / slot;
        if behind > next + 1 {
            summary.dropped += (behind - next) as u64;
            next = behind;
        }
        if take(&mut pool_size, &mut frame_buf)? {
            have_frame = true;
        }
        if !thumbed && now >= 1_000_000 {
            thumbed = true;
            thumbnail(&frame_buf, w, h, &opts.thumb);
        }
        if have_frame {
            writer.video_sample(&frame_buf, next * hns, hns, next % i64::from(fps) == 0)?;
            summary.frames += 1;
        }
        next += 1;
    }
    let _ = session.Close();
    let _ = pool.Close();
    if !thumbed && have_frame {
        // shorter than a second: the thumbnail from the last frame
        thumbnail(&frame_buf, w, h, &opts.thumb);
    }
    writer.finish()?;
    if !started {
        return Err("stopped before the first frame".into());
    }
    log::info!("video: {} frames, {} dropped", summary.frames, summary.dropped);
    Ok(summary)
}

/// `thumb.png`, 320 px wide, from the frame as it goes to the encoder.
fn thumbnail(nv12: &[u8], w: u32, h: u32, path: &std::path::Path) {
    let (rgba, tw, th) = nv12::thumb(nv12, w as usize, h as usize, 320);
    if let Err(err) = super::write_png(path, &rgba, tw as u32, th as u32) {
        log::debug!("video: thumbnail: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_fit_h264() {
        assert_eq!(frame_size(1920, 1080), (1920, 1080, 1));
        assert_eq!(frame_size(1921, 1081), (1920, 1080, 1), "even");
        assert_eq!(frame_size(3840, 2160), (3840, 2160, 1));
        assert_eq!(frame_size(5120, 2880), (2560, 1440, 2), "5K is halved");
        assert_eq!(frame_size(5120, 1440), (2560, 720, 2), "past 4096 wide");
    }

    #[test]
    fn bitrates() {
        assert_eq!(bitrate(1920, 1080, 60), 18_662_400);
        assert_eq!(bitrate(320, 240, 30), 4_000_000);
        assert_eq!(bitrate(3840, 2160, 60), 74_649_600);
        assert_eq!(bitrate(7680, 4320, 120), 80_000_000);
    }
}

/// A WinRT Direct3D device for tests that build a capture session without recording.
#[cfg(test)]
pub fn test_device() -> IDirect3DDevice {
    d3d().expect("Direct3D").2
}
