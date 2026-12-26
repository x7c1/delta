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
        summary: "list the comment threads on a board's nodes, edges and lanes, those awaiting \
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
        args: "<board> <node-edge-or-lane-id> --body <text> [--node | --edge | --lane]",
        summary: "start a comment thread on a node, edge or lane",
        values: &["--body"],
        flags: &["--node", "--edge", "--lane"],
        build: |given, usage| {
            let [board, target] = given.exactly(usage)?;
            let body = given.required(usage, "--body")?;
            let kinds: Vec<WireCommentTargetKind> = [
                ("--node", WireCommentTargetKind::Node),
                ("--edge", WireCommentTargetKind::Edge),
                ("--lane", WireCommentTargetKind::Lane),
            ]
            .into_iter()
            .filter(|(flag, _)| given.flags.contains(flag))
            .map(|(_, kind)| kind)
            .collect();
            if kinds.len() > 1 {
                return Err(usage_error(
                    usage,
                    "--node, --edge and --lane conflict".into(),
                ));
            }
            let kind = kinds.first().copied();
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
        name: "add-lane",
        args: "<board> --label <text> [--id <id>] [--before <lane-id>]",
        summary: "add a lane, at the right end or before another lane",
        values: &["--label", "--id", "--before"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddLane {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                before: given.values.remove("--before"),
                group: None,
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-lane",
        args: "<board> <lane-id> [--label <text>] [--before <lane-id> | --last]",
        summary: "rename a lane, or move it before another lane or to the right end",
        values: &["--label", "--before"],
        flags: &["--last"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let before = given.value_or_flag(usage, "--before", "--last")?;
            if label.is_none() && before.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --before or --last".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetLane {
                    id,
                    label,
                    before,
                    group: None,
                },
            })
        },
    },
    CommandUsage {
        name: "rm-lane",
        args: "<board> <lane-id>",
        summary: "remove a lane, leaving its nodes in no lane",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            Ok(Command::Change {
                board,
                op: WireBoardOp::RemoveLane { id },
            })
        },
    },
    CommandUsage {
        name: "add-node",
        args: "<board> --label <text> [--id <id>] [--note <text>] [--lane <lane-id>]",
        summary: "add a node",
        values: &["--label", "--id", "--note", "--lane"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddNode {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                note: given.values.remove("--note"),
                lane: given.values.remove("--lane"),
                group: None,
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-node",
        args: "<board> <node-id> [--label <text>] [--note <text> | --no-note] \
               [--lane <lane-id> | --no-lane]",
        summary: "change a node's label, note or lane",
        values: &["--label", "--note", "--lane"],
        flags: &["--no-note", "--no-lane"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let note = given.value_or_flag(usage, "--note", "--no-note")?;
            let lane = given.value_or_flag(usage, "--lane", "--no-lane")?;
            if label.is_none() && note.is_none() && lane.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --note, --no-note, --lane or --no-lane".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetNode {
                    id,
                    label,
                    note,
                    lane,
                    group: None,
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
            let label = given.value_or_flag(usage, "--label", "--no-label")?;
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
