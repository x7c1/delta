//! What a request logged, read back as it would reach the log file.

use std::io::Write;
use std::sync::{Arc, Mutex, OnceLock};

use tracing::subscriber::{DefaultGuard, NoSubscriber};
use tracing::Dispatch;
use tracing_subscriber::{fmt, EnvFilter};

/// The buffer a [`capture`] subscriber writes into.
#[derive(Clone, Default)]
pub(super) struct LogCapture(Arc<Mutex<Vec<u8>>>);

impl LogCapture {
    /// Everything logged so far, as plain text (no ANSI, no timestamps).
    pub(super) fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }

    /// The lines logged so far under `target`.
    pub(super) fn lines_of(&self, target: &str) -> Vec<String> {
        self.text()
            .lines()
            .filter(|line| line.contains(target))
            .map(str::to_owned)
            .collect()
    }
}

impl Write for LogCapture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> fmt::MakeWriter<'a> for LogCapture {
    type Writer = LogCapture;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// Install a thread-local subscriber filtered by `directives` until the
/// returned guard drops, and hand back the buffer it writes to.
///
/// A no-op dispatcher is kept alive for the whole test process first, so that
/// `tracing` never caches a callsite's interest from another test thread's
/// lack of a subscriber (the same reason the use-case crate's warning capture
/// gives). The `#[tokio::test]` current-thread runtime keeps the middleware on
/// this thread.
pub(super) fn capture(directives: &str) -> (LogCapture, DefaultGuard) {
    static ANCHOR: OnceLock<Dispatch> = OnceLock::new();
    ANCHOR.get_or_init(|| Dispatch::new(NoSubscriber::default()));
    let capture = LogCapture::default();
    let subscriber = fmt()
        .with_writer(capture.clone())
        .with_env_filter(EnvFilter::new(directives))
        .without_time()
        .with_ansi(false)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);
    (capture, guard)
}
