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
        args: "<board> [--all]",
        summary: "list the discussions on a board's nodes, edges, lanes and groups, those \
                  awaiting your reply first (--all: those the user resolved too)",
        values: &[],
        flags: &["--all"],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            Ok(Command::Comments {
                board,
                all: given.flags.contains("--all"),
            })
        },
    },
    CommandUsage {
        name: "comment",
        args: "<board> <node-edge-lane-or-group-id> --body <text> \
               [--node | --edge | --lane | --group]",
        summary: "start a discussion on a node, edge, lane or group",
        values: &["--body"],
        flags: &["--node", "--edge", "--lane", "--group"],
        build: |given, usage| {
            let [board, target] = given.exactly(usage)?;
            let body = given.required(usage, "--body")?;
            let kinds = [
                ("--node", WireCommentTargetKind::Node),
                ("--edge", WireCommentTargetKind::Edge),
                ("--lane", WireCommentTargetKind::Lane),
                ("--group", WireCommentTargetKind::Group),
            ];
            let flag = given.at_most_one(usage, &kinds.map(|(flag, _)| flag))?;
            let kind = kinds
                .into_iter()
                .find(|(name, _)| flag == Some(*name))
                .map(|(_, kind)| kind);
            Ok(Command::Comment {
                board,
                target,
                kind,
                body,
            })
        },
    },
    CommandUsage {
        name: "discussion",
        args: "<board> <discussion-id> [--all]",
        summary: "print a discussion from your last comment on (--all: from the start)",
        values: &[],
        flags: &["--all"],
        build: |given, usage| {
            let [board, discussion] = given.exactly(usage)?;
            Ok(Command::Discussion {
                board,
                discussion,
                all: given.flags.contains("--all"),
            })
        },
    },
    CommandUsage {
        name: "reply",
        args: "<board> <discussion-id> --body <text>",
        summary: "reply in a discussion",
        values: &["--body"],
        flags: &[],
        build: |given, usage| {
            let [board, discussion] = given.exactly(usage)?;
            let body = given.required(usage, "--body")?;
            Ok(Command::Reply {
                board,
                discussion,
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
        name: "add-group",
        args: "<board> --label <text> [--id <id>] [--before <group-id>] [--group <group-id>]",
        summary: "add a group, after its siblings or before another, inside another with --group",
        values: &["--label", "--id", "--before", "--group"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddGroup {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                before: given.values.remove("--before"),
                group: given.values.remove("--group"),
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-group",
        args: "<board> <group-id> [--label <text>] [--group <group-id> | --no-group]",
        summary: "rename a group, put it in another group, or take it out of all groups",
        values: &["--label", "--group"],
        flags: &["--no-group"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let group = given.value_or_flag(usage, "--group", "--no-group")?;
            if label.is_none() && group.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --group or --no-group".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetGroup { id, label, group },
            })
        },
    },
    CommandUsage {
        name: "rm-group",
        args: "<board> <group-id>",
        summary: "remove a group, leaving what was in it in the group around it, if any",
        values: &[],
        flags: &[],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            Ok(Command::Change {
                board,
                op: WireBoardOp::RemoveGroup { id },
            })
        },
    },
    CommandUsage {
        name: "add-lane",
        args: "<board> --label <text> [--id <id>] [--before <lane-id>] [--group <group-id>]",
        summary: "add a lane, at the right end or before another lane, in a group with --group",
        values: &["--label", "--id", "--before", "--group"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            let op = WireBoardOp::AddLane {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                before: given.values.remove("--before"),
                group: given.values.remove("--group"),
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-lane",
        args: "<board> <lane-id> [--label <text>] [--before <lane-id> | --last] \
               [--group <group-id> | --no-group]",
        summary: "rename a lane, move it before another lane or to the right end, or change \
                  its group",
        values: &["--label", "--before", "--group"],
        flags: &["--last", "--no-group"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let before = given.value_or_flag(usage, "--before", "--last")?;
            let group = given.value_or_flag(usage, "--group", "--no-group")?;
            if label.is_none() && before.is_none() && group.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --before, --last, --group or --no-group".into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetLane {
                    id,
                    label,
                    before,
                    group,
                },
            })
        },
    },
    CommandUsage {
        name: "rm-lane",
        args: "<board> <lane-id>",
        summary: "remove a lane, leaving its nodes in the group it was in, if any",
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
        args: "<board> --label <text> [--id <id>] [--note <text>] \
               [--lane <lane-id> | --group <group-id>]",
        summary: "add a node, in a lane or in a group if one is given",
        values: &["--label", "--id", "--note", "--lane", "--group"],
        flags: &[],
        build: |given, usage| {
            let [board] = given.exactly(usage)?;
            given.at_most_one(usage, &["--lane", "--group"])?;
            let op = WireBoardOp::AddNode {
                label: given.required(usage, "--label")?,
                id: given.values.remove("--id"),
                note: given.values.remove("--note"),
                lane: given.values.remove("--lane"),
                group: given.values.remove("--group"),
            };
            Ok(Command::Change { board, op })
        },
    },
    CommandUsage {
        name: "set-node",
        args: "<board> <node-id> [--label <text>] [--note <text> | --no-note] \
               [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]",
        summary: "change a node's label or note, or the lane or group it is in",
        values: &["--label", "--note", "--lane", "--group"],
        flags: &["--no-note", "--no-lane", "--no-group"],
        build: |given, usage| {
            let [board, id] = given.exactly(usage)?;
            let label = given.values.remove("--label");
            let note = given.value_or_flag(usage, "--note", "--no-note")?;
            given.at_most_one(usage, &["--lane", "--no-lane", "--group", "--no-group"])?;
            let lane = given.value_or_flag(usage, "--lane", "--no-lane")?;
            let group = given.value_or_flag(usage, "--group", "--no-group")?;
            if label.is_none() && note.is_none() && lane.is_none() && group.is_none() {
                return Err(usage_error(
                    usage,
                    "give --label, --note, --no-note, --lane, --no-lane, --group or --no-group"
                        .into(),
                ));
            }
            Ok(Command::Change {
                board,
                op: WireBoardOp::SetNode {
                    id,
                    label,
                    note,
                    lane,
                    group,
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
