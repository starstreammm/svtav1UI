//! Suspend only the current encoder/recognizer child, never the heartbeat runtime.

#[cfg(unix)]
pub fn set(pid: u32, pause: bool) -> std::io::Result<()> {
    let signal = if pause { libc::SIGSTOP } else { libc::SIGCONT };
    // The caller owns the live, unreaped child.
    if unsafe { libc::kill(pid as libc::pid_t, signal) } == -1 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(windows)]
pub fn set(pid: u32, pause: bool) -> std::io::Result<()> {
    use std::ffi::c_void;
    type Handle = *mut c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn CloseHandle(handle: Handle) -> i32;
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn NtSuspendProcess(handle: Handle) -> i32;
        fn NtResumeProcess(handle: Handle) -> i32;
    }
    // PROCESS_SUSPEND_RESUME; the handle is closed on both status paths.
    unsafe {
        let handle = OpenProcess(0x0800, 0, pid);
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let status = if pause {
            NtSuspendProcess(handle)
        } else {
            NtResumeProcess(handle)
        };
        CloseHandle(handle);
        if status < 0 {
            return Err(std::io::Error::other(format!(
                "Suspend/resume status {status:#x}"
            )));
        }
    }
    Ok(())
}
