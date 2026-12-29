//! Helpers shared by the crate's unit tests.

/// Run the command `command` builds, retrying while the kernel reports the
/// executable as busy.
///
/// An executable a test wrote just now can still be open for writing in a
/// child that another test's thread forked before its `exec` (the child
/// inherits every descriptor until then, `O_CLOEXEC` or not), and Linux refuses
/// to execute a file open for writing (`ETXTBSY`). Writing to a temporary file
/// and renaming it does not help, since the child's descriptor still refers to
/// the same inode. The window lasts only until that child's `exec`, so a few
/// retries outlast it, as Go's `os/exec` tests do.
pub(crate) fn run_fresh_executable(
    command: impl Fn() -> std::process::Command,
) -> std::io::Result<std::process::Output> {
    for _ in 0..50 {
        match command().output() {
            Err(err) if err.kind() == std::io::ErrorKind::ExecutableFileBusy => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            result => return result,
        }
    }
    command().output()
}
