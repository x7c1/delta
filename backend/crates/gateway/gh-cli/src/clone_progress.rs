//! Reading git's progress lines off a `gh repo clone`'s stderr.

use delta_usecase::CloneProgress;

/// The progress git reports in `line`, one of the `\r`- or `\n`-separated
/// segments of its stderr, or `None` when the line is not a progress line.
///
/// git writes progress as `<phase>: <count or percent> …`, with a `remote: `
/// prefix for the phases the server runs:
///
/// ```text
/// remote: Enumerating objects: 1520, done.
/// remote: Counting objects:  45% (450/1000)
/// Receiving objects:  45% (450/1000), 1.20 MiB | 1.00 MiB/s
/// Resolving deltas: 100% (300/300), done.
/// Updating files:  30% (3/10)
/// ```
///
/// A line counts when its phase is plain words and what follows the colon
/// starts with a number; the number is the percent when a `%` follows it.
/// Anything else — `Cloning into '…'...`, `fatal: …`, a warning — is not
/// progress, and is what an error message is made of.
pub(crate) fn parse_progress(line: &str) -> Option<CloneProgress> {
    let line = line.trim();
    let line = line.strip_prefix("remote:").map(str::trim).unwrap_or(line);
    let (phase, rest) = line.split_once(':')?;
    let phase = phase.trim();
    let is_words = !phase.is_empty() && phase.chars().all(|c| c.is_ascii_alphabetic() || c == ' ');
    if !is_words || is_diagnostic(phase) {
        return None;
    }
    let rest = rest.trim_start();
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    let percent = rest[digits.len()..]
        .starts_with('%')
        .then(|| digits.parse::<u8>().ok())
        .flatten()
        .filter(|percent| *percent <= 100);
    Some(CloneProgress {
        phase: phase.to_owned(),
        percent,
    })
}

/// Whether `phase` is the label of a diagnostic rather than a progress phase.
fn is_diagnostic(phase: &str) -> bool {
    ["fatal", "error", "warning", "hint"]
        .iter()
        .any(|label| phase.eq_ignore_ascii_case(label))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn progress(phase: &str, percent: Option<u8>) -> Option<CloneProgress> {
        Some(CloneProgress {
            phase: phase.to_owned(),
            percent,
        })
    }

    #[test]
    fn a_local_phase_with_a_percent_is_progress() {
        assert_eq!(
            parse_progress("Receiving objects:  45% (450/1000), 1.20 MiB | 1.00 MiB/s"),
            progress("Receiving objects", Some(45))
        );
        assert_eq!(
            parse_progress("Resolving deltas: 100% (300/300), done."),
            progress("Resolving deltas", Some(100))
        );
    }

    #[test]
    fn a_remote_phase_loses_its_prefix() {
        assert_eq!(
            parse_progress("remote: Counting objects:  45% (450/1000)"),
            progress("Counting objects", Some(45))
        );
    }

    #[test]
    fn a_phase_with_a_count_and_no_percent_is_progress_without_one() {
        assert_eq!(
            parse_progress("remote: Enumerating objects: 1520, done."),
            progress("Enumerating objects", None)
        );
    }

    #[test]
    fn diagnostics_and_other_lines_are_not_progress() {
        for line in [
            "Cloning into '/home/dev/.delta/repos/x7c1/.delta-clone-tmp-delta'...",
            "fatal: repository 'https://github.com/x7c1/nope/' not found",
            "error: 1 lines of output",
            "warning: You appear to have cloned an empty repository.",
            "remote: Total 1520 (delta 300), reused 0 (delta 0), pack-reused 1200",
            "",
        ] {
            assert_eq!(parse_progress(line), None, "{line:?}");
        }
    }
}
