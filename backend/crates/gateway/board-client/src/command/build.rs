//! Building a [`Command`] from its arguments, one arm per command name.

use delta_wire::board_api::WireBoardOp;

use super::{usage_error, Command, Given};
use crate::usage::CommandUsage;
use crate::BoardCliError;

impl Given {
    /// The command these arguments make for `usage`.
    pub(super) fn build(&mut self, usage: &CommandUsage) -> Result<Command, BoardCliError> {
        let command = match usage.name {
            "list" | "help" => {
                self.positionals(usage, 0, 0)?;
                if usage.name == "help" {
                    Command::Help
                } else {
                    Command::List
                }
            }
            "create" => {
                let [board] = self.exactly(usage)?;
                let title = self.required(usage, "--title")?;
                Command::Create { board, title }
            }
            "show" => {
                let mut positionals = self.positionals(usage, 1, 2)?.into_iter();
                let board = positionals.next().unwrap_or_default();
                Command::Show {
                    board,
                    node: positionals.next(),
                }
            }
            "add-node" => {
                let [board] = self.exactly(usage)?;
                let op = WireBoardOp::AddNode {
                    label: self.required(usage, "--label")?,
                    id: self.values.remove("--id"),
                    note: self.values.remove("--note"),
                };
                Command::Change { board, op }
            }
            "set-node" => {
                let [board, id] = self.exactly(usage)?;
                let label = self.values.remove("--label");
                let note = match (
                    self.values.remove("--note"),
                    self.flags.contains("--no-note"),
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
                Command::Change {
                    board,
                    op: WireBoardOp::SetNode { id, label, note },
                }
            }
            "rm-node" => {
                let [board, id] = self.exactly(usage)?;
                Command::Change {
                    board,
                    op: WireBoardOp::RemoveNode { id },
                }
            }
            "add-edge" => {
                let [board] = self.exactly(usage)?;
                let op = WireBoardOp::AddEdge {
                    from: self.required(usage, "--from")?,
                    to: self.required(usage, "--to")?,
                    label: self.values.remove("--label"),
                };
                Command::Change { board, op }
            }
            "set-edge" => {
                let [board, id] = self.exactly(usage)?;
                let label = match (
                    self.values.remove("--label"),
                    self.flags.contains("--no-label"),
                ) {
                    (Some(_), true) => {
                        return Err(usage_error(usage, "--label and --no-label conflict".into()))
                    }
                    (Some(label), false) => Some(label),
                    (None, true) => None,
                    (None, false) => {
                        return Err(usage_error(usage, "give --label or --no-label".into()))
                    }
                };
                Command::Change {
                    board,
                    op: WireBoardOp::SetEdge { id, label },
                }
            }
            "rm-edge" => {
                let [board, id] = self.exactly(usage)?;
                Command::Change {
                    board,
                    op: WireBoardOp::RemoveEdge { id },
                }
            }
            "apply" => {
                let [board] = self.exactly(usage)?;
                Command::Apply { board }
            }
            other => unreachable!("no parser for the listed command {other}"),
        };
        Ok(command)
    }
}
