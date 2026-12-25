//! Every `delta-board` command, described once: its name, its arguments, the
//! one line the help prints for it, the options it takes, and how its
//! arguments become a [`Command`].
//!
//! Adding a command is adding an entry to [`COMMANDS`] (and a variant to
//! [`Command`] when it does something new); the usage lines, the help and
//! the parser all read it from here.

use std::fmt;

use delta_wire::board_api::{WireBoardOp, WireCommentTargetKind};

use super::given::Given;
use super::{usage_error, Command};
use crate::BoardCliError;

/// How a command's arguments, already split, become a [`Command`].
type Build = fn(&mut Given, &CommandUsage) -> Result<Command, BoardCliError>;

/// One command: what the help lists of it, and how it is parsed.
#[derive(Clone, Copy)]
pub(crate) struct CommandUsage {
    /// The command's name, its first argument.
    pub name: &'static str,
    /// Its arguments, after the name.
    pub args: &'static str,
    /// What it does, in one line.
    pub summary: &'static str,
    /// Options followed by a value (`--label <text>`).
    pub(super) values: &'static [&'static str],
    /// Options that stand alone (`--no-note`).
    pub(super) flags: &'static [&'static str],
    /// Builds the command from its arguments.
    pub(super) build: Build,
}

/// Commands are told apart by name, which is unique in [`COMMANDS`].
impl PartialEq for CommandUsage {
    fn eq(&self, other: &Self) -> bool {
        self.name == other.name
    }
}

impl Eq for CommandUsage {}

impl fmt::Debug for CommandUsage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CommandUsage")
            .field("name", &self.name)
            .field("args", &self.args)
            .finish_non_exhaustive()
    }
}

/// Every command, in the order the help lists them.
pub(crate) const COMMANDS: &[CommandUsage] = &[
    CommandUsage {
        name: "list",
        args: "",
        summary: "list the boards under the session's working directory",
        values: &[],
        flags: &[],
        build: |given, usage| {
            given.positionals(usage, 0, 0)?;
            Ok(Command::List)
        },
    },
    CommandUsage {
        name: "create",
        args: "<board> --title <text>",
        summary: "create an empty board",
        values: &["--title"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let title = given.required(usage, "--title")?;
            Ok(Command::Create { board, title })
        },
    },
    CommandUsage {
        name: "show",
        args: "<board> [<node-id>]",
        summary: "print a board, or one node and the edges touching it",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let mut positionals = given.positionals(usage, 1, 2)?.into_iter();
            let board = positionals.next().unwrap_or_default();
            Ok(Command::Show {
                board,
                node: positionals.next(),
            })
        },
    },
    CommandUsage {
        name: "changes",
        args: "<board> [--all]",
        summary: "print what the user changed on a board since you last looked \
                  (--all: yours too)",
        values: &[],
        flags: &["--all"],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            Ok(Command::Changes {
                board,
                all: given.flags.contains("--all"),
            })
        },
    },
    CommandUsage {
        name: "comments",
        args: "<board>",
        summary: "list the comment threads on a board's nodes and edges, those awaiting \
                  your reply first",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            Ok(Command::Comments { board })
        },
    },
    CommandUsage {
        name: "comment",
        args: "<board> <node-or-edge-id> --body <text> [--node | --edge]",
        summary: "start a comment thread on a node or edge",
        values: &["--body"],
        flags: &["--node", "--edge"],
        build: |given, usage| {
            let [board, target] = given.exactly(usage)?;
            let body = given.required(usage, "--body")?;
            let kind = match (
                given.flags.contains("--node"),
                given.flags.contains("--edge"),
            ) {
                (true, true) => {
                    return Err(usage_error(usage, "--node and --edge conflict".into()))
                }
                (true, false) => Some(WireCommentTargetKind::Node),
                (false, true) => Some(WireCommentTargetKind::Edge),
                (false, false) => None,
            };
            Ok(Command::Comment {
                board,
                target,
                kind,
                body,
            })
        },
    },
    CommandUsage {
        name: "thread",
        args: "<board> <thread-id> [--all]",
        summary: "print a comment thread from your last comment on (--all: from the start)",
        values: &[],
        flags: &["--all"],
        build: |given, usage| {
            let [board, thread] = given.exactly(usage)?;
            Ok(Command::Thread {
                board,
                thread,
                all: given.flags.contains("--all"),
            })
        },
    },
    CommandUsage {
        name: "reply",
        args: "<board> <thread-id> --body <text>",
        summary: "reply in a comment thread",
        values: &["--body"],
        flags: &[],
        build: |given, usage| {
            let [board, thread] = given.exactly(usage)?;
            let body = given.required(usage, "--body")?;
            Ok(Command::Reply {
                board,
                thread,
                body,
            })
        },
    },
    CommandUsage {
        name: "set-board",
        args: "<board> --title <text>",
        summary: "change a board's title",
        values: &["--title"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::SetBoard {
                title: given.required(usage, "--title")?,
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "rm-board",
        args: "<board>",
        summary: "delete a board's file, only when the user asks for it",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            Ok(Command::Remove { board })
        },
    },
    CommandUsage {
        name: "add-node",
        args: "<board> --label <text> [--id <id>] [--note <text>]",
        summary: "add a node",
        values: &["--label", "--id", "--note"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddNode {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                note: given.values.remove("--note"),
                lane: None,
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-node",
        args: "<board> <node-id> [--label <text>] [--note <text> | --no-note]",
        summary: "change a node's label or note",
        values: &["--label", "--note"],
        flags: &["--no-note"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let note = match (
                given.values.remove("--note"),
                given.flags.contains("--no-note"),
            ) {
                (Some(_), true) => {
                    return Err(usage_error(usage, "--note and --no-note conflict".into()))
                }
                (Some(note), false) => Some(Some(note)),
                (None, true) => Some(None),
                (None, false) => None,
            };
            if label.is_none() && note.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --note or --no-note".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetNode {
                    id,
                    label,
                    note,
                    lane: None,
                },
            })
        },
    },
    CommandUsage {
        name: "rm-node",
        args: "<board> <node-id>",
        summary: "remove a node and every edge touching it",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            Ok(Command::Change {
                board,
                op: WireBoardOp::RemoveNode { id },
            })
        },
    },
    CommandUsage {
        name: "add-edge",
        args: "<board> --from <id> --to <id> [--id <id>] [--label <text>]",
        summary: "add an edge between two nodes",
        values: &["--from", "--to", "--id", "--label"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddEdge {
                id: given.values.remove("--id"),
                from: given.required(usage, "--from")?,
                to: given.required(usage, "--to")?,
                label: given.values.remove("--label"),
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-edge",
        args: "<board> <edge-id> [--label <text> | --no-label] [--from <id>] [--to <id>]",
        summary: "change or clear an edge's label, or move its ends",
        values: &["--label", "--from", "--to"],
        flags: &["--no-label"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = match (
                given.values.remove("--label"),
                given.flags.contains("--no-label"),
            ) {
                (Some(_), true) => {
                    return Err(usage_error(usage, "--label and --no-label conflict".into()))
                }
                (Some(label), false) => Some(Some(label)),
                (None, true) => Some(None),
                (None, false) => None,
            };
            let from = given.values.remove("--from");
            let to = given.values.remove("--to");
            if label.is_none() && from.is_none() && to.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --no-label, --from or --to".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetEdge {
                    id,
                    from,
                    to,
                    label,
                },
            })
        },
    },
    CommandUsage {
        name: "rm-edge",
        args: "<board> <edge-id>",
        summary: "remove an edge",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            Ok(Command::Change {
                board,
                op: WireBoardOp::RemoveEdge { id },
            })
        },
    },
    CommandUsage {
        name: "apply",
        args: "<board>",
        summary: "apply the batch {\"ops\": [...]} read from stdin in one request",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            Ok(Command::Apply { board })
        },
    },
    CommandUsage {
        name: "help",
        args: "",
        summary: "print this list",
        values: &[],
        flags: &[],
        build: |given, usage| {
            given.positionals(usage, 0, 0)?;
            Ok(Command::Help)
        },
    },
];
