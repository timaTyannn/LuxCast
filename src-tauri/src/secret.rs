//! API keys kept by Windows (the Credential Manager, «LuxCast:<name>»), never in settings.json: only
//! this user on this computer reads them back.

#[cfg(windows)]
mod imp {
    use windows::Win32::Security::Credentials::*;
    use windows::core::{HSTRING, PWSTR};

    fn target(name: &str) -> HSTRING {
        HSTRING::from(format!("LuxCast:{name}"))
    }

    /// Keeps `value` under `name` (an empty one takes it away).
    pub fn set(name: &str, value: &str) -> Result<(), String> {
        let t = target(name);
        if value.is_empty() {
            // SAFETY: a plain call with a live string; a missing one is fine.
            let _ = unsafe { CredDeleteW(&t, CRED_TYPE_GENERIC, None) };
            return Ok(());
        }
        let mut blob = value.as_bytes().to_vec();
        let mut tname: Vec<u16> = format!("LuxCast:{name}").encode_utf16().chain([0]).collect();
        let mut user: Vec<u16> = "LuxCast".encode_utf16().chain([0]).collect();
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(tname.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: PWSTR(user.as_mut_ptr()),
            ..Default::default()
        };
        // SAFETY: every pointer in `cred` points into a local that outlives the call.
        unsafe { CredWriteW(&cred, 0) }.map_err(|e| format!("key: {e}"))
    }

    /// The value kept under `name`, if any.
    pub fn get(name: &str) -> Option<String> {
        let mut p: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: Windows allocates the credential; it is read within its blob size and freed.
        unsafe {
            CredReadW(&target(name), CRED_TYPE_GENERIC, None, &mut p).ok()?;
            let c = &*p;
            let bytes = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec();
            CredFree(p.cast());
            String::from_utf8(bytes).ok().filter(|s| !s.is_empty())
        }
    }
}

#[cfg(windows)]
pub use imp::{get, set};

#[cfg(not(windows))]
pub fn get(_: &str) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn set(_: &str, _: &str) -> Result<(), String> {
    Err("Windows only".into())
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn a_key_is_kept_and_taken_away() {
        let name = format!("test-{}", std::process::id());
        super::set(&name, "sk-test").unwrap();
        assert_eq!(super::get(&name).as_deref(), Some("sk-test"));
        super::set(&name, "").unwrap();
        assert_eq!(super::get(&name), None);
    }
}
