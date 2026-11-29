//! What LuxCast's windows are like, into the log: to find what catches the mouse over a window (the
//! owner could not drag, minimise or close the editor after a recording, and nothing of it showed in a
//! hidden run). Each line: the window's label, shown or not, enabled, styles, place; and which window,
//! of which process, is under the middle of the editor's title bar.

use tauri::{AppHandle, Manager, Runtime};

/// Writes the state of our windows to the log, `when` saying at what moment.
pub fn windows<R: Runtime>(app: &AppHandle<R>, when: &str) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, POINT, RECT};
        use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;
        use windows::Win32::UI::WindowsAndMessaging::{
            GA_ROOT, GWL_EXSTYLE, GWL_STYLE, GetAncestor, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, WindowFromPoint,
        };
        let me = std::process::id();
        let describe = |hwnd: HWND| -> String {
            // SAFETY: plain queries on a window handle into locals; a gone window makes them fail.
            unsafe {
                let mut class = [0u16; 128];
                let n = GetClassNameW(hwnd, &mut class) as usize;
                let mut title = [0u16; 128];
                let t = GetWindowTextW(hwnd, &mut title) as usize;
                let mut pid = 0u32;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                format!("{:#x} «{}» class {} pid {}{}", hwnd.0 as usize, String::from_utf16_lossy(&title[..t]), String::from_utf16_lossy(&class[..n]), pid, if pid == me { " (LuxCast)" } else { "" })
            }
        };
        let mut editor_bar = None;
        for label in [crate::MAIN, crate::record::PICK, crate::record::BAR, crate::editor::LABEL] {
            let Some(w) = app.get_webview_window(label) else { continue };
            let Ok(hwnd) = w.hwnd() else { continue };
            // SAFETY: as above, our own live windows.
            unsafe {
                let mut r = RECT::default();
                let _ = GetWindowRect(hwnd, &mut r);
                let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
                let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                log::info!(
                    "diag {when}: {label} shown={} enabled={} style={style:#x} ex={ex:#x} at ({}, {}) {}×{}",
                    IsWindowVisible(hwnd).as_bool(),
                    IsWindowEnabled(hwnd).as_bool(),
                    r.left,
                    r.top,
                    r.right - r.left,
                    r.bottom - r.top
                );
                if label == crate::editor::LABEL && IsWindowVisible(hwnd).as_bool() {
                    editor_bar = Some(POINT { x: (r.left + r.right) / 2, y: r.top + 24 });
                }
            }
        }
        // SAFETY: plain queries.
        unsafe {
            if let Some(p) = editor_bar {
                let under = WindowFromPoint(p);
                let root = GetAncestor(under, GA_ROOT);
                log::info!("diag {when}: under the editor's title bar ({}, {}): {}, its top window {}", p.x, p.y, describe(under), describe(root));
            }
            log::info!("diag {when}: in front: {}", describe(GetForegroundWindow()));
        }
    }
    #[cfg(not(windows))]
    let _ = (app, when);
}

/// Logs the windows a moment after the editor opens, and again a little later.
pub fn after_editor_opens<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(2));
        windows(&app, "editor +2 s");
        std::thread::sleep(std::time::Duration::from_secs(6));
        windows(&app, "editor +8 s");
    });
}
