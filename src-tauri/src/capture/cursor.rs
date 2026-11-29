//! The cursor, apart from the picture (the editor draws it anew: bigger, smooth, with its clicks):
//! - where it is: a low-level mouse hook (every move and every press and release of the left, right
//!   and middle buttons, stamped the moment they happen) and a 30 Hz look for moves the hook misses;
//! - what it looks like: each new cursor shape is kept once as a PNG with its hot spot, and Windows'
//!   standard ones are named (arrow, I-beam, hand…) so the editor can draw them crisp at any size.
//!
//! Everything lands in `cursor.json` in the recording's pixels and milliseconds.

use serde::Serialize;

/// One shape of the cursor.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Shape {
    /// Windows' standard cursor it is (`arrow`, `ibeam`, `hand`, `wait`, `appstarting`, `cross`,
    /// `move`, `nwse`, `nesw`, `we`, `ns`, `no`, `help`, `up`), or `custom`.
    pub kind: String,
    /// `cursor-<n>.png` in the recording's folder.
    pub file: String,
    pub w: u32,
    pub h: u32,
    /// The hot spot inside the picture (px).
    pub hx: u32,
    pub hy: u32,
}

/// `cursor.json`.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Log {
    pub version: u32,
    /// The recording's frame (px); positions are in it (they can be outside: the cursor left the area).
    pub w: u32,
    pub h: u32,
    /// [ms, x, y]
    pub moves: Vec<[i64; 3]>,
    /// [ms, x, y, button (0 left, 1 right, 2 middle), held ms]
    pub clicks: Vec<[i64; 5]>,
    /// [ms, shape index or -1 hidden]
    pub shapes: Vec<[i64; 2]>,
    pub kinds: Vec<Shape>,
    /// Shortcuts and special keys pressed: [ms, virtual key, modifiers (1 Ctrl, 2 Alt, 4 Shift, 8 Win)].
    /// Plain typing is never kept (see [`keep_key`]).
    pub keys: Vec<[i64; 3]>,
}

/// Whether a press shows as a key on screen: a shortcut (Ctrl, Alt or Win held) or a key that types
/// nothing (Enter, Esc, Tab, Backspace, Delete, arrows, Home…, F-keys, Print Screen). Letters, digits
/// and signs typed alone or with Shift are not kept: a password never reaches the file.
pub fn keep_key(vk: u32, mods: u32) -> bool {
    let modifier = matches!(vk, 0x10 | 0x11 | 0x12 | 0x5B | 0x5C | 0xA0..=0xA5);
    if modifier {
        return false;
    }
    let special = matches!(vk, 0x08 | 0x09 | 0x0D | 0x1B | 0x21..=0x28 | 0x2C | 0x2D | 0x2E | 0x70..=0x87);
    special || mods & (1 | 2 | 8) != 0
}

/// Where the recording's pixel (0, 0) is on the screen, and how screen px become recording px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    pub left: i32,
    pub top: i32,
    /// 1 or 2 (a halved 5K screen).
    pub scale: i32,
}

impl Frame {
    pub fn map(&self, x: i32, y: i32) -> (i64, i64) {
        (i64::from((x - self.left) / self.scale.max(1)), i64::from((y - self.top) / self.scale.max(1)))
    }
}

/// Presses waiting for their release: [ms, x, y, button] by button.
#[derive(Default)]
pub struct Presses {
    open: [Option<(i64, i64, i64)>; 3],
}

impl Presses {
    pub fn down(&mut self, b: usize, t: i64, x: i64, y: i64) {
        if b < 3 {
            self.open[b] = Some((t, x, y));
        }
    }

    /// The release: the click, with how long it was held.
    pub fn up(&mut self, b: usize, t: i64) -> Option<[i64; 5]> {
        let (t0, x, y) = self.open.get_mut(b)?.take()?;
        Some([t0, x, y, b as i64, (t - t0).max(0)])
    }

    /// The recording ended with buttons still held.
    pub fn close(&mut self, t: i64) -> Vec<[i64; 5]> {
        (0..3).filter_map(|b| self.up(b, t)).collect()
    }
}

/// Turns the cursor's picture drawn on black and on white into straight RGBA: the difference is the
/// transparency. Pixels that invert what is under them (old I-beams) become opaque black.
pub fn unmatte(on_black: &[u8], on_white: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; on_black.len()];
    for i in (0..on_black.len()).step_by(4) {
        let (bb, bg, br) = (i32::from(on_black[i]), i32::from(on_black[i + 1]), i32::from(on_black[i + 2]));
        let (wb, wg, wr) = (i32::from(on_white[i]), i32::from(on_white[i + 1]), i32::from(on_white[i + 2]));
        let diff = ((wr - br) + (wg - bg) + (wb - bb)) / 3;
        if diff < -64 {
            // inverted: brighter on black than on white
            out[i..i + 4].copy_from_slice(&[0, 0, 0, 255]);
            continue;
        }
        let alpha = 255 - diff.clamp(0, 255);
        let a = alpha.clamp(0, 255);
        let un = |c: i32| {
            if a == 0 { 0 } else { (c * 255 / a).clamp(0, 255) as u8 }
        };
        // BGRA in, RGBA out
        out[i] = un(br);
        out[i + 1] = un(bg);
        out[i + 2] = un(bb);
        out[i + 3] = a as u8;
    }
    out
}

#[cfg(windows)]
pub use imp::run;

#[cfg(windows)]
mod imp {
    use std::collections::HashMap;
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::mpsc::{Sender, channel};
    use std::sync::{Arc, Mutex};

    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::WindowsAndMessaging::*;

    use super::{Frame, Log, Presses, Shape, unmatte};
    use crate::capture::clock::{RecClock, qpc};

    enum Ev {
        Move(i64, i32, i32),
        Down(i64, usize, i32, i32),
        Up(i64, usize),
        Key(i64, u32, u32),
    }

    /// The keys held now (repeats are not presses), and the modifiers among them.
    static HELD: Mutex<[bool; 256]> = Mutex::new([false; 256]);

    unsafe extern "system" fn key_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            // SAFETY: for WH_KEYBOARD_LL, lparam points at a KBDLLHOOKSTRUCT for this call.
            let k = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let vk = (k.vkCode & 0xff) as usize;
            let down = matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            if let Ok(mut held) = HELD.lock() {
                let repeat = down && held[vk];
                held[vk] = down;
                let on = |a: usize, b: usize| held[a] || held[b];
                let mods = u32::from(on(0xA2, 0xA3) || held[0x11]) | (u32::from(on(0xA4, 0xA5) || held[0x12]) << 1) | (u32::from(on(0xA0, 0xA1) || held[0x10]) << 2) | (u32::from(on(0x5B, 0x5C)) << 3);
                if down
                    && !repeat
                    && super::keep_key(vk as u32, mods)
                    && let Ok(s) = SINK.lock()
                    && let Some(s) = s.as_ref()
                {
                    let _ = s.send(Ev::Key(qpc(), vk as u32, mods));
                }
            }
        }
        // SAFETY: passing the event on, as every hook must.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    static SINK: Mutex<Option<Sender<Ev>>> = Mutex::new(None);

    unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            // SAFETY: for WH_MOUSE_LL, lparam points at an MSLLHOOKSTRUCT for this call.
            let m = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
            let now = qpc();
            let ev = match wparam.0 as u32 {
                WM_MOUSEMOVE => Some(Ev::Move(now, m.pt.x, m.pt.y)),
                WM_LBUTTONDOWN => Some(Ev::Down(now, 0, m.pt.x, m.pt.y)),
                WM_RBUTTONDOWN => Some(Ev::Down(now, 1, m.pt.x, m.pt.y)),
                WM_MBUTTONDOWN => Some(Ev::Down(now, 2, m.pt.x, m.pt.y)),
                WM_LBUTTONUP => Some(Ev::Up(now, 0)),
                WM_RBUTTONUP => Some(Ev::Up(now, 1)),
                WM_MBUTTONUP => Some(Ev::Up(now, 2)),
                _ => None,
            };
            if let Some(ev) = ev
                && let Ok(s) = SINK.lock()
                && let Some(s) = s.as_ref()
            {
                let _ = s.send(ev);
            }
        }
        // SAFETY: passing the event on, as every hook must.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    /// Windows' standard cursors, by their handle.
    fn standard() -> Vec<(isize, &'static str)> {
        let ids = [
            (IDC_ARROW, "arrow"),
            (IDC_IBEAM, "ibeam"),
            (IDC_HAND, "hand"),
            (IDC_WAIT, "wait"),
            (IDC_APPSTARTING, "appstarting"),
            (IDC_CROSS, "cross"),
            (IDC_SIZEALL, "move"),
            (IDC_SIZENWSE, "nwse"),
            (IDC_SIZENESW, "nesw"),
            (IDC_SIZEWE, "we"),
            (IDC_SIZENS, "ns"),
            (IDC_NO, "no"),
            (IDC_HELP, "help"),
            (IDC_UPARROW, "up"),
        ];
        // SAFETY: shared system cursors; never destroyed.
        ids.iter().filter_map(|(id, name)| unsafe { LoadCursorW(None, *id) }.ok().map(|h| (h.0 as isize, *name))).collect()
    }

    /// The cursor `h` drawn into RGBA, with its size and hot spot.
    fn picture(h: HCURSOR) -> Option<(Vec<u8>, u32, u32, u32, u32)> {
        // SAFETY: GDI objects made here are deleted here; the bitmaps from GetIconInfo too.
        unsafe {
            let mut info = ICONINFO::default();
            GetIconInfo(HICON(h.0), &mut info).ok()?;
            let mut bm = BITMAP::default();
            let src = if info.hbmColor.is_invalid() { info.hbmMask } else { info.hbmColor };
            GetObjectW(src.into(), size_of::<BITMAP>() as i32, Some((&mut bm as *mut BITMAP).cast()));
            let w = bm.bmWidth.max(1) as u32;
            let mut hh = bm.bmHeight.max(1) as u32;
            if info.hbmColor.is_invalid() {
                hh /= 2; // a monochrome cursor: AND mask over XOR mask
            }
            let (hx, hy) = (info.xHotspot, info.yHotspot);
            if !info.hbmColor.is_invalid() {
                let _ = DeleteObject(info.hbmColor.into());
            }
            if !info.hbmMask.is_invalid() {
                let _ = DeleteObject(info.hbmMask.into());
            }
            let draw = |bg: u8| -> Option<Vec<u8>> {
                let screen = GetDC(None);
                let dc = CreateCompatibleDC(Some(screen));
                let bmi = BITMAPINFO {
                    bmiHeader: BITMAPINFOHEADER {
                        biSize: size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: w as i32,
                        biHeight: -(hh as i32),
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB.0,
                        ..Default::default()
                    },
                    ..Default::default()
                };
                let mut bits = std::ptr::null_mut();
                let dib = CreateDIBSection(Some(dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
                let old = SelectObject(dc, dib.into());
                std::ptr::write_bytes(bits as *mut u8, bg, (w * hh * 4) as usize);
                let _ = DrawIconEx(dc, 0, 0, HICON(h.0), w as i32, hh as i32, 0, None, DI_NORMAL);
                let px = std::slice::from_raw_parts(bits as *const u8, (w * hh * 4) as usize).to_vec();
                SelectObject(dc, old);
                let _ = DeleteObject(dib.into());
                let _ = DeleteDC(dc);
                ReleaseDC(None, screen);
                Some(px)
            };
            let black = draw(0)?;
            let white = draw(255)?;
            Some((unmatte(&black, &white), w, hh, hx, hy))
        }
    }

    /// The window's place on the screen (what Graphics Capture records of it).
    fn window_frame(hwnd: isize, scale: i32) -> Option<Frame> {
        let mut r = RECT::default();
        // SAFETY: a plain query into a local; a gone window makes it fail.
        unsafe { DwmGetWindowAttribute(HWND(hwnd as *mut _), DWMWA_EXTENDED_FRAME_BOUNDS, (&mut r as *mut RECT).cast(), size_of::<RECT>() as u32) }.ok()?;
        Some(Frame { left: r.left, top: r.top, scale })
    }

    static THREAD: AtomicU32 = AtomicU32::new(0);

    /// Logs the cursor until `stop`, into `dir` (the shapes' PNGs) and the returned log. `frame` places
    /// the recording on the screen; for a window (`hwnd`), it follows the window.
    pub fn run(dir: &Path, frame: Frame, hwnd: Option<isize>, size: (u32, u32), clock: Arc<RecClock>, stop: Arc<AtomicBool>, keys: bool) -> Log {
        let (tx, rx) = channel::<Ev>();
        if let Ok(mut s) = SINK.lock() {
            *s = Some(tx);
        }
        let mut log = Log { version: 1, w: size.0, h: size.1, ..Default::default() };
        let mut frame = frame;
        let std_cursors = standard();
        let mut known: HashMap<isize, i64> = HashMap::new();
        let mut presses = Presses::default();
        let mut last_shape = i64::MIN;
        let mut last_pos = (i64::MIN, i64::MIN);
        let mut last_move_t = i64::MIN;
        // SAFETY: the hook and the timer belong to this thread and are removed before it returns.
        unsafe {
            THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            let module = GetModuleHandleW(None).ok();
            let hk = SetWindowsHookExW(WH_MOUSE_LL, Some(hook), module.map(Into::into), 0);
            if let Err(err) = &hk {
                log::warn!("cursor: no mouse hook ({err}): positions only, no clicks");
            }
            if let Ok(mut held) = HELD.lock() {
                *held = [false; 256];
            }
            let kk = if keys { SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_hook), module.map(Into::into), 0).ok() } else { None };
            let timer = SetTimer(None, 0, 33, None);
            let ms = |at: i64| clock.rec_us(at).map(|us| us / 1000);
            let mut msg = MSG::default();
            while !stop.load(Ordering::SeqCst) {
                if GetMessageW(&mut msg, None, 0, 0).0 <= 0 {
                    break;
                }
                if msg.message == WM_TIMER {
                    if let Some(h) = hwnd
                        && let Some(f) = window_frame(h, frame.scale)
                    {
                        frame = f;
                    }
                    let mut ci = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
                    let now = qpc();
                    if GetCursorInfo(&mut ci).is_ok()
                        && let Some(t) = ms(now)
                    {
                        let shape = if ci.flags.0 & CURSOR_SHOWING.0 == 0 || ci.hCursor.is_invalid() {
                            -1
                        } else {
                            let key = ci.hCursor.0 as isize;
                            match known.get(&key) {
                                Some(&i) => i,
                                None => {
                                    let i = log.kinds.len() as i64;
                                    let kind = std_cursors.iter().find(|(h, _)| *h == key).map_or("custom", |(_, n)| n);
                                    let file = format!("cursor-{i}.png");
                                    let (w, h, hx, hy) = match picture(ci.hCursor) {
                                        Some((rgba, w, h, hx, hy)) => {
                                            if let Err(err) = crate::capture::write_png(&dir.join(&file), &rgba, w, h) {
                                                log::debug!("cursor: {err}");
                                            }
                                            (w, h, hx, hy)
                                        }
                                        None => (0, 0, 0, 0),
                                    };
                                    log.kinds.push(Shape { kind: kind.into(), file, w, h, hx, hy });
                                    known.insert(key, i);
                                    i
                                }
                            }
                        };
                        if shape != last_shape {
                            log.shapes.push([t, shape]);
                            last_shape = shape;
                        }
                        // moves the hook does not see (a program placing the cursor)
                        let p = frame.map(ci.ptScreenPos.x, ci.ptScreenPos.y);
                        if p != last_pos {
                            log.moves.push([t, p.0, p.1]);
                            last_pos = p;
                            last_move_t = t;
                        }
                    }
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
                // what the hook heard meanwhile
                while let Ok(ev) = rx.try_recv() {
                    match ev {
                        Ev::Move(at, x, y) => {
                            let Some(t) = ms(at) else { continue };
                            let p = frame.map(x, y);
                            // at most one move per 4 ms (a gaming mouse reports 1000 a second)
                            if p != last_pos && t - last_move_t >= 4 {
                                log.moves.push([t, p.0, p.1]);
                                last_pos = p;
                                last_move_t = t;
                            }
                        }
                        Ev::Down(at, b, x, y) => {
                            let Some(t) = ms(at) else { continue };
                            let p = frame.map(x, y);
                            if p != last_pos {
                                log.moves.push([t, p.0, p.1]);
                                last_pos = p;
                                last_move_t = t;
                            }
                            presses.down(b, t, p.0, p.1);
                        }
                        Ev::Up(at, b) => {
                            let t = ms(at).unwrap_or_else(|| clock.now_us() / 1000);
                            if let Some(c) = presses.up(b, t) {
                                log.clicks.push(c);
                            }
                        }
                        Ev::Key(at, vk, mods) => {
                            if let Some(t) = ms(at) {
                                log.keys.push([t, i64::from(vk), i64::from(mods)]);
                            }
                        }
                    }
                }
            }
            if let Ok(h) = hk {
                let _ = UnhookWindowsHookEx(h);
            }
            if let Some(h) = kk {
                let _ = UnhookWindowsHookEx(h);
            }
            let _ = KillTimer(None, timer);
        }
        if let Ok(mut s) = SINK.lock() {
            *s = None;
        }
        log.clicks.extend(presses.close(clock.now_us() / 1000));
        log.clicks.sort_by_key(|c| c[0]);
        log
    }

    /// Wakes the cursor's thread so it sees `stop`.
    pub fn wake() {
        let id = THREAD.load(Ordering::SeqCst);
        if id != 0 {
            // SAFETY: a plain post to a thread with a message queue.
            let _ = unsafe { PostThreadMessageW(id, WM_NULL, WPARAM(0), LPARAM(0)) };
        }
    }
}

#[cfg(windows)]
pub use imp::wake;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_to_recording() {
        let f = Frame { left: 100, top: 50, scale: 1 };
        assert_eq!(f.map(110, 60), (10, 10));
        assert_eq!(f.map(90, 40), (-10, -10), "outside the area stays outside");
        let half = Frame { left: 0, top: 0, scale: 2 };
        assert_eq!(half.map(200, 100), (100, 50));
    }

    #[test]
    fn presses_become_clicks_with_their_length() {
        let mut p = Presses::default();
        p.down(0, 1000, 5, 6);
        p.down(1, 1100, 7, 8);
        assert_eq!(p.up(0, 1080), Some([1000, 5, 6, 0, 80]));
        assert_eq!(p.up(0, 1200), None, "released once");
        assert_eq!(p.up(5, 1200), None, "no such button");
        assert_eq!(p.close(2000), vec![[1100, 7, 8, 1, 900]], "still held at the end");
    }

    #[test]
    fn cursor_pictures_lose_their_background() {
        // one opaque red pixel, one half-transparent black, one clear, one inverting
        let black = [0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 0];
        let white = [0, 0, 255, 0, 128, 128, 128, 0, 255, 255, 255, 0, 0, 0, 0, 0];
        let rgba = unmatte(&black, &white);
        assert_eq!(&rgba[0..4], &[255, 0, 0, 255]);
        assert_eq!(rgba[7], 127);
        assert_eq!(rgba[11], 0);
        assert_eq!(&rgba[12..16], &[0, 0, 0, 255], "an inverting pixel is opaque black");
    }

    #[test]
    fn only_shortcuts_and_special_keys_are_kept() {
        assert!(keep_key(0x43, 1), "Ctrl+C");
        assert!(keep_key(0x0D, 0) && keep_key(0x25, 0) && keep_key(0x74, 4), "Enter, ←, Shift+F5");
        assert!(!keep_key(0x41, 0) && !keep_key(0x41, 4) && !keep_key(0x31, 0) && !keep_key(0x20, 0), "a, A, 1, space: typing");
        assert!(!keep_key(0xA2, 1), "Ctrl alone");
        assert!(keep_key(0x53, 8), "Win+S");
    }
}
