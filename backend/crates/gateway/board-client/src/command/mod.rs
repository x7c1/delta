//! A `delta-board` command line, parsed.

use delta_wire::board_api::{WireBoardOp, WireCommentTargetKind};

use crate::usage::all_usage_lines;
use crate::BoardCliError;

mod catalog;
pub(crate) use catalog::{CommandUsage, COMMANDS};

mod given;
use given::Given;

/// What a `delta-board` command line asks for. A `board` is the path as given,
/// not yet resolved against the working directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Command {
    /// `help`, `--help` or `-h`: print the command list.
    Help,
    /// `<command> --help`: print that command's usage.
    UsageOf(&'static CommandUsage),
    List,
    Create {
        board: String,
        title: String,
    },
    Show {
        board: String,
        node: Option<String>,
    },
    /// `changes`: what the user changed on the board since the session last
    /// looked, and with `all` the agent's own changes too.
    Changes {
        board: String,
        all: bool,
    },
    /// `comments`: the discussions of the board the user has not
    /// resolved, and with `all` the resolved ones too.
    Comments {
        board: String,
        all: bool,
    },
    /// `comment`: start a discussion on the node, edge, lane or group `target`,
    /// of the kind given, or of the kind the board has with that id when `kind`
    /// is `None`.
    Comment {
        board: String,
        target: String,
        kind: Option<WireCommentTargetKind>,
        body: String,
    },
    /// `discussion`: one discussion from the agent's last comment on, or with
    /// all its comments.
    Discussion {
        board: String,
        discussion: String,
        all: bool,
    },
    /// `reply`: add a comment to the end of a discussion.
    Reply {
        board: String,
        discussion: String,
        body: String,
    },
    /// `rm-board`: delete the board's file.
    Remove {
        board: String,
    },
    /// A command that sends one operation: `set-board`, and `add-…`,
    /// `set-…` and `rm-…` for a group, a lane, a node and an edge.
    Change {
        board: String,
        op: WireBoardOp,
    },
    /// `apply`: send the batch read from stdin.
    Apply {
        board: String,
    },
}

impl Command {
    /// Parse the arguments after the program name.
    pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Command, BoardCliError> {
        let mut args = args.into_iter();
        let Some(name) = args.next() else {
            return Err(BoardCliError::Usage {
                message: "no command given".into(),
                usage: all_usage_lines(),
            });
        };
        let name = match name.as_str() {
            "--help" | "-h" => "help".to_owned(),
            _ => name,
        };
        let Some(usage) = CommandUsage::of(&name) else {
            return Err(BoardCliError::Usage {
                message: format!("unknown command: {name}"),
                usage: all_usage_lines(),
            });
        };
        let mut given = Given::split(args, usage)?;
        if given.help && usage.name != "help" {
            return Ok(Command::UsageOf(usage));
        }
        (usage.build)(&mut given, usage)
    }
}

/// A usage error of `usage`'s command, with its usage line.
fn usage_error(usage: &CommandUsage, message: String) -> BoardCliError {
    BoardCliError::Usage {
        message,
        usage: usage.usage_line(),
    }
}

#[cfg(test)]
mod tests;
