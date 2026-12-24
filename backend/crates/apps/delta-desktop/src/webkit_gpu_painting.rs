//! Turning off WebKitGTK's dedicated GPU painting threads on Linux, to avoid a
//! crash of the web process when Delta quits.
//!
//! WebKitGTK paints with Skia on the GPU in worker threads of the web process
//! (`WebKitWebProcess`), named `SkiaGPUWorker`. On a machine with the NVIDIA
//! driver, that thread often dies with SIGSEGV inside the driver's
//! `libnvidia-eglcore.so` (seen with 595.99.02) while the web process tears
//! down, mostly when Delta quits. Delta itself does not crash, but the desktop
//! shows a crash notification each time. Other WebKitGTK apps report the same
//! crash in the same library on exit.
//!
//! `WEBKIT_SKIA_GPU_PAINTING_THREADS` sets how many of those threads WebKitGTK
//! starts. With `0` it starts none, so the crashing thread no longer exists:
//! the trade-off is that GPU painting moves onto the web process's main
//! thread, beside the page's scripts and layout. On the one NVIDIA machine it
//! was tried on, the crash stopped and scrolling long conversations and
//! working on boards did not feel slower (speed was not measured). The value
//! is set whatever the GPU vendor, so start-up probes no driver.
//!
//! `main` sets it ([`apply_to_env`]) before any thread starts, and the web
//! process WebKitGTK spawns later inherits it.
//! A value the user already set is kept, so `WEBKIT_SKIA_GPU_PAINTING_THREADS=1`
//! (or any other count) still overrides it. An empty value counts as unset:
//! it is not a count, so WebKitGTK would ignore it and start its default
//! number of threads, the crashing one among them.
//!
//! The commands Delta starts (tmux and the agent sessions in it, `codex`,
//! `git`, `gh`, the opener for files and links) inherit the variable too, and
//! so would another WebKitGTK app the user starts from one of them. Keeping
//! it out of them would need a way to remove a variable on every command the
//! server starts, which the gateways do not have — they only set the
//! configuration's `child_env` on top of the inherited environment — and the
//! tmux server, once started, hands its own copy of the environment to every
//! later pane. That is a larger change than this workaround deserves, so they
//! inherit it. The variable only affects WebKitGTK's painting.
//!
//! Remove this module once the NVIDIA driver or WebKitGTK fixes the crash on
//! teardown.

use std::ffi::OsStr;

/// The variable WebKitGTK reads the number of GPU painting threads from.
const VAR: &str = "WEBKIT_SKIA_GPU_PAINTING_THREADS";

const NO_THREADS: &str = "0";

/// Set `WEBKIT_SKIA_GPU_PAINTING_THREADS=0` in this process's environment,
/// unless the user already set it.
///
/// Must run at the very start of `main`, before any thread starts: changing
/// the environment while another thread may read it (GTK, the tokio runtime,
/// the log writer) is unsound.
pub fn apply_to_env() {
    if let Some(value) = value_to_set(std::env::var_os(VAR).as_deref()) {
        std::env::set_var(VAR, value);
    }
}

/// What to set the variable to, given its `current` value: `0` when it is
/// unset or empty, nothing when the user set a value of their own (even one
/// that is not valid UTF-8).
fn value_to_set(current: Option<&OsStr>) -> Option<&'static str> {
    match current {
        Some(value) if !value.is_empty() => None,
        _ => Some(NO_THREADS),
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;

    use super::*;

    #[test]
    fn an_unset_variable_is_set_to_no_threads() {
        assert_eq!(value_to_set(None), Some("0"));
    }

    #[test]
    fn an_empty_variable_counts_as_unset() {
        assert_eq!(value_to_set(Some(OsStr::new(""))), Some("0"));
    }

    #[test]
    fn a_value_the_user_set_is_kept() {
        assert_eq!(value_to_set(Some(OsStr::new("1"))), None);
        assert_eq!(value_to_set(Some(OsStr::new("0"))), None);
        let not_utf8 = OsString::from_vec(vec![0xff]);
        assert_eq!(value_to_set(Some(&not_utf8)), None);
    }

    #[test]
    fn applying_sets_the_variable_only_when_the_user_did_not() {
        // The only test that touches this variable; std serialises its own
        // environment access, and nothing else in the test process reads it.
        std::env::remove_var(VAR);
        apply_to_env();
        assert_eq!(std::env::var(VAR).as_deref(), Ok("0"));

        std::env::set_var(VAR, "2");
        apply_to_env();
        assert_eq!(std::env::var(VAR).as_deref(), Ok("2"));
        std::env::remove_var(VAR);
    }
}
