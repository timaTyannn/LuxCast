//! The picture: Windows Graphics Capture of a monitor or a window (the cursor left out, no yellow
//! frame where Windows allows it), or DXGI Desktop Duplication for a monitor when Graphics Capture
//! refuses (some Windows 10); cut to the area, turned into NV12 and handed to Media Foundation's H.264
//! encoder at a fixed frame rate. A still screen repeats its last frame, so the file has every frame of
//! every second (the editor steps by frames and the sound lines up by time).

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
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO, IDXGIDevice, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource,
};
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
    pub frames: u64,
    /// Frames that were late and dropped (the encoder could not keep up).
    pub dropped: u64,
    pub encoder: String,
    pub hardware: bool,
    /// The rate it was recorded at (the asked one, or the monitor's when that is lower).
    pub fps: u32,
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
        Width: w.max(2),
        Height: h.max(2),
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

/// The part of the picture recorded (px inside the item) and how it becomes the frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    /// The frame (even) and the halving.
    pub fw: u32,
    pub fh: u32,
    pub scale: u32,
}

impl Region {
    pub fn of(source: Source, item_w: u32, item_h: u32) -> Region {
        let (x, y, w, h) = match source {
            Source::Monitor { crop: Some([x, y, w, h]), .. } => {
                let x = x.min(item_w.saturating_sub(2));
                let y = y.min(item_h.saturating_sub(2));
                (x, y, w.min(item_w - x), h.min(item_h - y))
            }
            _ => (0, 0, item_w, item_h),
        };
        let (fw, fh, scale) = frame_size(w, h);
        Region { x, y, w, h, fw, fh, scale }
    }
}

/// Copies `r` of `src` (whose picture is `avail` big) through the staging texture into `frame` (NV12).
fn read_into(context: &ID3D11DeviceContext, tex: &ID3D11Texture2D, src: &ID3D11Texture2D, avail: (u32, u32), r: Region, frame: &mut [u8], threads: usize) -> Result<(), String> {
    let (bw, bh) = (avail.0.saturating_sub(r.x).min(r.w), avail.1.saturating_sub(r.y).min(r.h));
    if bw < 2 || bh < 2 {
        return Ok(());
    }
    // SAFETY: both textures are alive; the box lies inside both; the map is read within its pitch.
    unsafe {
        let b = D3D11_BOX { left: r.x, top: r.y, front: 0, right: r.x + bw, bottom: r.y + bh, back: 1 };
        context.CopySubresourceRegion(tex, 0, 0, 0, 0, src, 0, Some(&b));
        let mut m = D3D11_MAPPED_SUBRESOURCE::default();
        context.Map(tex, 0, D3D11_MAP_READ, 0, Some(&mut m)).map_err(|e| format!("map: {e}"))?;
        let pitch = m.RowPitch as usize;
        let data = std::slice::from_raw_parts(m.pData as *const u8, pitch * r.h as usize);
        let plan = nv12::Plan { pitch, cw: bw as usize, ch: bh as usize, w: r.fw as usize, h: r.fh as usize, scale: r.scale as usize };
        nv12::convert(data, plan, frame, threads);
        context.Unmap(tex, 0);
    }
    Ok(())
}

/// Windows Graphics Capture: a monitor or a window.
struct Wgc {
    context: ID3D11DeviceContext,
    rt: IDirect3DDevice,
    tex: ID3D11Texture2D,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    pool_size: SizeInt32,
    /// The window was closed (Graphics Capture's `Closed`): the recording ends there.
    closed: Arc<AtomicBool>,
}

impl Wgc {
    fn open(source: Source) -> Result<(Wgc, u32, u32), String> {
        if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
            return Err("Windows Graphics Capture is not supported here (Windows 10 1903+)".into());
        }
        let (device, context, rt) = d3d()?;
        let item = item_of(source)?;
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
        if matches!(source, Source::Window { .. })
            && let Err(err) = session.SetIncludeSecondaryWindows(true)
        {
            log::debug!("video: menus of the window not included (before 24H2): {err}");
        }
        let (iw, ih) = (size.Width.max(2) as u32, size.Height.max(2) as u32);
        let r = Region::of(source, iw, ih);
        let tex = staging(&device, r.w, r.h)?;
        let closed = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&closed);
        let _ = item.Closed(&windows::Foundation::TypedEventHandler::new(move |_, _| {
            flag.store(true, Ordering::SeqCst);
            Ok(())
        }));
        session.StartCapture().map_err(|e| format!("capture start: {e}"))?;
        Ok((Wgc { context, rt, tex, pool, session, pool_size: size, closed }, iw, ih))
    }

    /// The newest frame waiting, if any, into `frame`.
    fn take(&mut self, r: Region, frame: &mut [u8], threads: usize) -> Result<bool, String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(crate::i18n::t("Окно закрылось", "The window was closed").into());
        }
        let mut newest = None;
        while let Ok(f) = self.pool.TryGetNextFrame() {
            if let Some(old) = newest.replace(f) {
                let _ = old.Close();
            }
        }
        let Some(f) = newest else { return Ok(false) };
        let content = f.ContentSize().map_err(|e| e.to_string())?;
        let surface = f.Surface().map_err(|e| e.to_string())?;
        let access: IDirect3DDxgiInterfaceAccess = surface.cast().map_err(|e| e.to_string())?;
        // SAFETY: the frame's texture lives until the frame is closed below.
        let src: ID3D11Texture2D = unsafe { access.GetInterface() }.map_err(|e| e.to_string())?;
        read_into(&self.context, &self.tex, &src, (content.Width.max(0) as u32, content.Height.max(0) as u32), r, frame, threads)?;
        let _ = f.Close();
        // a window changed its size: the pool follows (the frame keeps its first size, the rest black)
        if (content.Width != self.pool_size.Width || content.Height != self.pool_size.Height) && content.Width > 0 && content.Height > 0 {
            self.pool.Recreate(&self.rt, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, content).map_err(|e| e.to_string())?;
            self.pool_size = content;
        }
        Ok(true)
    }

    fn close(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

/// DXGI Desktop Duplication: a monitor, on the adapter that drives it.
struct Dxgi {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    output: IDXGIOutput1,
    dup: Option<IDXGIOutputDuplication>,
    tex: ID3D11Texture2D,
}

impl Dxgi {
    /// The output showing the monitor `hmonitor`, its size.
    fn open(hmonitor: isize, r: Option<Region>) -> Result<(Dxgi, u32, u32), String> {
        // SAFETY: plain DXGI enumeration and device creation; everything kept is reference counted.
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1().map_err(|e| format!("DXGI: {e}"))?;
            for a in 0..16 {
                let Ok(adapter) = factory.EnumAdapters1(a) else {
                    break;
                };
                for o in 0..16 {
                    let Ok(output) = adapter.EnumOutputs(o) else {
                        break;
                    };
                    let Ok(desc) = output.GetDesc() else { continue };
                    if desc.Monitor.0 as isize != hmonitor {
                        continue;
                    }
                    let mut device = None;
                    let mut context = None;
                    D3D11CreateDevice(
                        &adapter,
                        D3D_DRIVER_TYPE_UNKNOWN,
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
                    let output: IDXGIOutput1 = output.cast().map_err(|e| e.to_string())?;
                    let dup = output.DuplicateOutput(&device).map_err(|e| format!("Desktop Duplication: {e}"))?;
                    let rc = desc.DesktopCoordinates;
                    let (w, h) = ((rc.right - rc.left).max(2) as u32, (rc.bottom - rc.top).max(2) as u32);
                    let (tw, th) = r.map_or((w, h), |r| (r.w, r.h));
                    let tex = staging(&device, tw, th)?;
                    return Ok((Dxgi { device, context, output, dup: Some(dup), tex }, w, h));
                }
            }
        }
        Err("Desktop Duplication: no output for the monitor".into())
    }

    fn take(&mut self, r: Region, iw: u32, ih: u32, frame: &mut [u8], threads: usize) -> Result<bool, String> {
        if self.dup.is_none() {
            // lost (a mode change, the secure desktop): duplicate again
            // SAFETY: a plain call on live objects.
            self.dup = unsafe { self.output.DuplicateOutput(&self.device) }.ok();
        }
        let Some(dup) = self.dup.clone() else {
            return Ok(false);
        };
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut res: Option<IDXGIResource> = None;
        // SAFETY: out pointers to locals; the frame is released below on every path.
        match unsafe { dup.AcquireNextFrame(0, &mut info, &mut res) } {
            Ok(()) => {}
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(false),
            Err(e) if e.code() == DXGI_ERROR_ACCESS_LOST => {
                self.dup = None;
                return Ok(false);
            }
            Err(e) => return Err(format!("Desktop Duplication: {e}")),
        }
        let result = (|| -> Result<bool, String> {
            // only the pointer moved: the picture is the same
            if info.LastPresentTime == 0 {
                return Ok(false);
            }
            let src: ID3D11Texture2D = res.as_ref().ok_or("no frame")?.cast().map_err(|e| e.to_string())?;
            read_into(&self.context, &self.tex, &src, (iw, ih), r, frame, threads)?;
            Ok(true)
        })();
        // SAFETY: the frame acquired above.
        let _ = unsafe { dup.ReleaseFrame() };
        result
    }
}

/// Where the frames come from.
enum Grabber {
    Wgc(Wgc),
    Dxgi(Dxgi),
}

impl Grabber {
    fn take(&mut self, r: Region, iw: u32, ih: u32, frame: &mut [u8], threads: usize) -> Result<bool, String> {
        match self {
            Grabber::Wgc(g) => g.take(r, frame, threads),
            Grabber::Dxgi(g) => g.take(r, iw, ih, frame, threads),
        }
    }

    fn close(&mut self) {
        if let Grabber::Wgc(g) = self {
            g.close();
        }
    }
}

/// The grabber for `source`: Graphics Capture, or Desktop Duplication for a monitor it refuses
/// (`LUXCAST_CAPTURE=dxgi` asks for Desktop Duplication directly, for the developers' checks).
fn grabber(source: Source) -> Result<(Grabber, u32, u32), String> {
    let monitor = match source {
        Source::Monitor { monitor, .. } => Some(monitor),
        Source::Window { .. } => None,
    };
    let dxgi_first = monitor.is_some() && std::env::var("LUXCAST_CAPTURE").is_ok_and(|v| v == "dxgi");
    if !dxgi_first {
        match Wgc::open(source) {
            Ok((g, w, h)) => return Ok((Grabber::Wgc(g), w, h)),
            Err(err) if monitor.is_some() => {
                log::warn!("video: Graphics Capture refused ({err}), trying Desktop Duplication")
            }
            Err(err) => return Err(err),
        }
    }
    let monitor = monitor.ok_or("a window needs Graphics Capture")?;
    let (g, w, h) = Dxgi::open(monitor, None)?;
    let r = Region::of(source, w, h);
    let (g, _, _) = (Dxgi { tex: staging(&g.device, r.w, r.h)?, ..g }, w, h);
    Ok((Grabber::Dxgi(g), w, h))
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
    let (mut grab, iw, ih) = grabber(opts.source)?;
    let r = Region::of(opts.source, iw, ih);
    let (w, h) = (r.fw, r.fh);
    let refresh = match opts.source {
        Source::Monitor { monitor, .. } => crate::monitors::refresh_hz(Some(monitor), None),
        Source::Window { hwnd } => crate::monitors::refresh_hz(None, Some(hwnd)),
    };
    let fps = crate::monitors::fps_for(opts.fps.clamp(1, 120), refresh);
    if fps != opts.fps {
        log::info!("video: {} fps asked, the monitor shows {} Hz: recording at {fps}", opts.fps, refresh.unwrap_or(0));
    }
    let writer = Writer::video(&opts.out, w, h, fps, bitrate(w, h, fps))?;
    log::info!(
        "video: {w}×{h} ({}×{} at {},{}, scale 1/{}) {fps} fps, {}, encoder «{}»{}",
        r.w,
        r.h,
        r.x,
        r.y,
        r.scale,
        if matches!(grab, Grabber::Wgc(_)) { "Graphics Capture" } else { "Desktop Duplication" },
        writer.encoder,
        if writer.hardware { " (hardware)" } else { "" }
    );

    let mut frame_buf = vec![16u8; nv12::size(w as usize, h as usize)];
    frame_buf[(w * h) as usize..].fill(128);
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    let slot = 1_000_000i64 / i64::from(fps);
    let hns = 10_000_000i64 / i64::from(fps);
    let mut next: i64 = 0;
    let mut have_frame = false;
    let mut started = false;
    let mut thumbed = false;
    let mut summary = Summary { encoder: writer.encoder.clone(), hardware: writer.hardware, fps, ..Default::default() };
    let mut first_deadline = Instant::now() + Duration::from_secs(4);

    while !stop.load(Ordering::SeqCst) {
        if !started {
            // the first frame starts the recording's clock
            if grab.take(r, iw, ih, &mut frame_buf, threads)? {
                clock.start(qpc());
                started = true;
                have_frame = true;
                report(Event::Started { w, h, scale: r.scale, encoder: writer.encoder.clone(), hardware: writer.hardware });
            } else if Instant::now() > first_deadline {
                // Graphics Capture gave nothing for a monitor: Desktop Duplication instead
                if matches!(grab, Grabber::Wgc(_))
                    && let Source::Monitor { monitor, .. } = opts.source
                {
                    log::warn!("video: no frame from Graphics Capture in 4 s, trying Desktop Duplication");
                    grab.close();
                    let (g, w2, h2) = Dxgi::open(monitor, Some(r))?;
                    if (w2, h2) != (iw, ih) {
                        return Err("the monitor changed its size".into());
                    }
                    grab = Grabber::Dxgi(g);
                    first_deadline = Instant::now() + Duration::from_secs(4);
                    continue;
                }
                grab.close();
                return Err("no picture from Windows in 4 s".into());
            } else {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            }
        }
        if clock.is_paused() {
            // keep the newest picture for the moment it goes on
            let _ = grab.take(r, iw, ih, &mut frame_buf, threads);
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
        if grab.take(r, iw, ih, &mut frame_buf, threads)? {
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
    grab.close();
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

/// A WinRT Direct3D device for tests that build a capture session without recording.
#[cfg(test)]
pub fn test_device() -> IDirect3DDevice {
    d3d().expect("Direct3D").2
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

    #[test]
    fn regions_stay_inside() {
        let m = Source::Monitor { monitor: 0, crop: Some([1900, 1070, 640, 360]) };
        let r = Region::of(m, 1920, 1080);
        assert_eq!((r.x, r.y, r.w, r.h), (1900, 1070, 20, 10));
        let whole = Region::of(Source::Window { hwnd: 0 }, 1001, 701);
        assert_eq!((whole.w, whole.h, whole.fw, whole.fh, whole.scale), (1001, 701, 1000, 700, 1));
    }
}
