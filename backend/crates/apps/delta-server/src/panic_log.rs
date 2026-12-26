//! Panics in the log.
//!
//! The default panic hook writes to stderr only, which is outside the desktop
//! app's log file. [`install`] adds a line in the log, under [`TARGET`], to
//! what the hook in place prints.

use std::panic::{self, PanicHookInfo};

/// The `tracing` target of the lines.
const TARGET: &str = "delta_server::panic";

/// Log every panic from here on, after the hook in place has run.
pub(crate) fn install() {
    let printing = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        printing(info);
        log(info);
    }));
}

fn log(info: &PanicHookInfo<'_>) {
    let location = info
        .location()
        .map_or_else(|| "unknown".to_owned(), ToString::to_string);
    let message = info
        .payload_as_str()
        .map_or("(not a text)", without_sliced_text);
    tracing::error!(
        target: TARGET,
        location,
        thread = std::thread::current().name().unwrap_or("unnamed"),
        panic = message,
        "panicked"
    );
}

/// `message` without the text it quotes, when it is about slicing a `str` out
/// of bounds. The standard library then quotes the string itself, which may be
/// conversation text, after a backtick; the log holds no content.
fn without_sliced_text(message: &str) -> &str {
    let about_a_slice = message.contains("byte index") || message.contains("when slicing");
    match message.find('`') {
        Some(quoted) if about_a_slice => &message[..quoted],
        _ => message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_str_slice_does_not_quote_the_text() {
        let text = String::from("secrét prompt");
        let quiet = panic::catch_unwind(|| text[..5].len()).unwrap_err();
        let message = quiet.downcast_ref::<String>().unwrap();

        let logged = without_sliced_text(message);

        assert!(logged.contains("byte index 5"), "{logged}");
        assert!(!logged.contains("prompt"), "{logged}");
        assert_eq!(without_sliced_text("no `tmux` found"), "no `tmux` found");
    }
}
