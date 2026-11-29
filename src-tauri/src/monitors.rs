//! Monitors and windows for the picker: the monitor under the cursor (physical px, the process is
//! per-monitor DPI aware) and the windows on it that can be recorded.

use serde::Serialize;

/// A monitor: its place on the virtual desktop (physical px), its scale, its handle.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Monitor {
    pub handle: isize,
    pub left: i32,
    pub top: i32,
    pub w: i32,
    pub h: i32,
    pub scale: f64,
}

/// A window the picker can offer: its handle, its place inside the monitor (px), its title.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Win {
    pub hwnd: isize,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub title: String,
}

/// `[x, y, w, h]` of a window's rectangle clipped to the monitor, in its px; None when it is not on it.
pub fn clip(r: (i32, i32, i32, i32), m: &Monitor) -> Option<[i32; 4]> {
    let x0 = r.0.max(m.left);
    let y0 = r.1.max(m.top);
    let x1 = r.2.min(m.left + m.w);
    let y1 = r.3.min(m.top + m.h);
    (x1 - x0 >= 16 && y1 - y0 >= 16).then_some([x0 - m.left, y0 - m.top, x1 - x0, y1 - y0])
}

#[cfg(windows)]
pub use imp::{monitor_under_cursor, refresh_hz, window_rect, windows_on};

/// The frame rate a recording gets: `asked`, but above 60 never more than the monitor shows
/// (`refresh`, when known): 120 on a 60 Hz screen would only repeat frames.
pub fn fps_for(asked: u32, refresh: Option<u32>) -> u32 {
    match refresh {
        Some(r) if asked > 60 && (2..asked).contains(&r) => r.max(60),
        _ => asked,
    }
}

#[cfg(windows)]
mod imp {
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
    use windows::Win32::Graphics::Gdi::{
        DEVMODEW, ENUM_CURRENT_SETTINGS, EnumDisplaySettingsW, GetMonitorInfoW, HMONITOR, MONITOR_DEFAULTTONEAREST, MONITORINFO, MONITORINFOEXW, MonitorFromPoint, MonitorFromWindow,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetCursorPos, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible};
    use windows::core::BOOL;

    use super::{Monitor, Win, clip};

    /// The monitor that holds the screen point (x, y), or the nearest one.
    pub fn monitor_at(x: i32, y: i32) -> Option<Monitor> {
        // SAFETY: plain queries into locals.
        unsafe {
            let h = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            GetMonitorInfoW(h, &mut mi).ok().ok()?;
            let (mut dx, mut dy) = (96u32, 96u32);
            let _ = GetDpiForMonitor(h, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
            let r = mi.rcMonitor;
            Some(Monitor { handle: h.0 as isize, left: r.left, top: r.top, w: r.right - r.left, h: r.bottom - r.top, scale: f64::from(dx) / 96.0 })
        }
    }

    /// How many times a second a monitor (HMONITOR), or the one a window (HWND) is on, shows a picture.
    pub fn refresh_hz(monitor: Option<isize>, hwnd: Option<isize>) -> Option<u32> {
        // SAFETY: plain queries into locals; a gone monitor or window makes them fail.
        unsafe {
            let h = match (monitor, hwnd) {
                (Some(m), _) => HMONITOR(m as *mut _),
                (None, Some(w)) => MonitorFromWindow(HWND(w as *mut _), MONITOR_DEFAULTTONEAREST),
                _ => return None,
            };
            let mut mi = MONITORINFOEXW::default();
            mi.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            GetMonitorInfoW(h, (&mut mi as *mut MONITORINFOEXW).cast()).ok().ok()?;
            let mut dm = DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..Default::default() };
            EnumDisplaySettingsW(windows::core::PCWSTR(mi.szDevice.as_ptr()), ENUM_CURRENT_SETTINGS, &mut dm).ok().ok()?;
            // 0 and 1 mean «the hardware's default»: unknown
            (dm.dmDisplayFrequency > 1).then_some(dm.dmDisplayFrequency)
        }
    }

    pub fn monitor_under_cursor() -> Option<Monitor> {
        let mut p = POINT::default();
        // SAFETY: a plain query into a local.
        unsafe { GetCursorPos(&mut p) }.ok()?;
        monitor_at(p.x, p.y)
    }

    /// The window's rectangle as DWM draws it (no invisible borders), on the virtual desktop.
    pub fn window_rect(hwnd: isize) -> Option<(i32, i32, i32, i32)> {
        let mut r = RECT::default();
        // SAFETY: a plain query; a gone window makes it fail.
        unsafe { DwmGetWindowAttribute(HWND(hwnd as *mut _), DWMWA_EXTENDED_FRAME_BOUNDS, (&mut r as *mut RECT).cast(), size_of::<RECT>() as u32) }.ok()?;
        Some((r.left, r.top, r.right, r.bottom))
    }

    /// Visible top-level windows on the monitor, topmost first, not ours, not cloaked (other virtual
    /// desktops, suspended Store apps), not minimised.
    pub fn windows_on(m: &Monitor) -> Vec<Win> {
        struct Acc {
            me: u32,
            out: Vec<(isize, RECT, String)>,
        }
        unsafe extern "system" fn each(hwnd: HWND, lp: LPARAM) -> BOOL {
            // SAFETY: lp is the &mut Acc passed to EnumWindows below, alive for the call.
            let acc = unsafe { &mut *(lp.0 as *mut Acc) };
            // SAFETY: read-only queries on a window handle EnumWindows gave.
            unsafe {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    return true.into();
                }
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                if pid == acc.me {
                    return true.into();
                }
                let mut cloaked = 0u32;
                let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4);
                if cloaked != 0 {
                    return true.into();
                }
                let mut r = RECT::default();
                if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, (&mut r as *mut RECT).cast(), size_of::<RECT>() as u32).is_ok() && r.right - r.left > 8 && r.bottom - r.top > 8 {
                    let mut buf = [0u16; 256];
                    let n = GetWindowTextW(hwnd, &mut buf) as usize;
                    acc.out.push((hwnd.0 as isize, r, String::from_utf16_lossy(&buf[..n])));
                }
            }
            true.into()
        }
        let mut acc = Acc { me: std::process::id(), out: Vec::new() };
        // SAFETY: the callback only touches `acc` through lp during this call.
        let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut acc as *mut Acc as isize)) };
        acc.out.into_iter().filter_map(|(hwnd, r, title)| clip((r.left, r.top, r.right, r.bottom), m).map(|[x, y, w, h]| Win { hwnd, x, y, w, h, title })).collect()
    }

    #[allow(dead_code)]
    fn _hmonitor(m: &Monitor) -> HMONITOR {
        HMONITOR(m.handle as *mut _)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rate_never_passes_the_screen_above_60() {
        assert_eq!(fps_for(120, Some(60)), 60);
        assert_eq!(fps_for(120, Some(144)), 120);
        assert_eq!(fps_for(120, Some(100)), 100);
        assert_eq!(fps_for(120, None), 120);
        assert_eq!(fps_for(60, Some(59)), 60);
        assert_eq!(fps_for(30, Some(60)), 30);
    }

    #[test]
    fn windows_are_clipped_to_the_monitor() {
        let m = Monitor { handle: 0, left: 1920, top: 0, w: 2560, h: 1440, scale: 1.25 };
        assert_eq!(clip((1900, -10, 2500, 400), &m), Some([0, 0, 580, 400]));
        assert_eq!(clip((0, 0, 1920, 1080), &m), None, "on the other monitor");
        assert_eq!(clip((4470, 0, 4500, 100), &m), None, "a 10 px sliver is not offered");
    }

    #[cfg(windows)]
    #[test]
    fn the_cursor_is_on_a_monitor() {
        let m = monitor_under_cursor().expect("a monitor");
        assert!(m.w > 0 && m.h > 0 && m.scale >= 1.0);
        // read-only: the windows there
        let _ = windows_on(&m);
    }
}
