//! The options each command takes.

use crate::usage::CommandUsage;

/// The options a command takes.
pub(super) struct Spec {
    /// Options followed by a value (`--label <text>`).
    pub(super) values: &'static [&'static str],
    /// Options that stand alone (`--no-note`).
    pub(super) flags: &'static [&'static str],
}

impl Spec {
    pub(super) fn of(usage: &CommandUsage) -> Spec {
        let (values, flags): (&[&str], &[&str]) = match usage.name {
            "create" => (&["--title"], &[]),
            "add-node" => (&["--label", "--id", "--note"], &[]),
            "set-node" => (&["--label", "--note"], &["--no-note"]),
            "add-edge" => (&["--from", "--to", "--label"], &[]),
            "set-edge" => (&["--label"], &["--no-label"]),
            _ => (&[], &[]),
        };
        Spec { values, flags }
    }
}
