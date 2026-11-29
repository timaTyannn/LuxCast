//! «Copy»: the finished video put on the clipboard as a file (CF_HDROP, as Explorer's «Copy»), to paste
//! into a chat or a folder.

/// Puts the file `path` on the clipboard.
#[cfg(windows)]
pub fn copy_file(path: &std::path::Path) -> Result<(), String> {
    use windows::Win32::Foundation::{HANDLE, POINT};
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData};
    use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::DROPFILES;

    if !path.is_file() {
        return Err(crate::i18n::t("Файла уже нет", "The file is gone").into());
    }
    // DROPFILES, then the path in UTF-16 and two zeros
    let wide: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain([0, 0]).collect();
    let head = size_of::<DROPFILES>();
    let size = head + wide.len() * 2;
    // SAFETY: the global block is ours until the clipboard takes it; it is written within its size.
    unsafe {
        let mem = GlobalAlloc(GMEM_MOVEABLE, size).map_err(|e| e.to_string())?;
        let p = GlobalLock(mem);
        if p.is_null() {
            return Err("clipboard: no memory".into());
        }
        let df = DROPFILES { pFiles: head as u32, pt: POINT::default(), fNC: false.into(), fWide: true.into() };
        std::ptr::copy_nonoverlapping((&df as *const DROPFILES).cast::<u8>(), p.cast::<u8>(), head);
        std::ptr::copy_nonoverlapping(wide.as_ptr().cast::<u8>(), p.cast::<u8>().add(head), wide.len() * 2);
        let _ = GlobalUnlock(mem);
        OpenClipboard(None).map_err(|e| format!("clipboard: {e}"))?;
        let r = EmptyClipboard().and_then(|()| SetClipboardData(u32::from(CF_HDROP.0), Some(HANDLE(mem.0))));
        let _ = CloseClipboard();
        r.map(|_| ()).map_err(|e| format!("clipboard: {e}"))
    }
}

#[cfg(not(windows))]
pub fn copy_file(_: &std::path::Path) -> Result<(), String> {
    Err("Windows only".into())
}
