//! The commands' usage lines and the help text.

/// One command as the help lists it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CommandUsage {
    /// The command's name, its first argument.
    pub name: &'static str,
    /// Its arguments, after the name.
    pub args: &'static str,
    /// What it does, in one line.
    pub summary: &'static str,
}

impl CommandUsage {
    /// `delta-board <name> <args>`.
    pub fn synopsis(&self) -> String {
        if self.args.is_empty() {
            format!("{PROGRAM} {}", self.name)
        } else {
            format!("{PROGRAM} {} {}", self.name, self.args)
        }
    }

    /// The usage line printed with a usage error.
    pub fn usage_line(&self) -> String {
        format!("usage: {}", self.synopsis())
    }

    /// The command named `name`.
    pub fn of(name: &str) -> Option<&'static CommandUsage> {
        COMMANDS.iter().find(|command| command.name == name)
    }
}

/// The name the command goes by inside a session.
pub(crate) const PROGRAM: &str = "delta-board";

/// Every command, in the order the help lists them.
pub(crate) const COMMANDS: &[CommandUsage] = &[
    CommandUsage {
        name: "list",
        args: "",
        summary: "list the boards under the session's working directory",
    },
    CommandUsage {
        name: "create",
        args: "<board> --title <text>",
        summary: "create an empty board",
    },
    CommandUsage {
        name: "show",
        args: "<board> [<node-id>]",
        summary: "print a board, or one node and the edges touching it",
    },
    CommandUsage {
        name: "add-node",
        args: "<board> --label <text> [--id <id>] [--note <text>]",
        summary: "add a node",
    },
    CommandUsage {
        name: "set-node",
        args: "<board> <node-id> [--label <text>] [--note <text> | --no-note]",
        summary: "change a node's label or note",
    },
    CommandUsage {
        name: "rm-node",
        args: "<board> <node-id>",
        summary: "remove a node and every edge touching it",
    },
    CommandUsage {
        name: "add-edge",
        args: "<board> --from <id> --to <id> [--label <text>]",
        summary: "add an edge between two nodes",
    },
    CommandUsage {
        name: "set-edge",
        args: "<board> <edge-id> (--label <text> | --no-label)",
        summary: "change or clear an edge's label",
    },
    CommandUsage {
        name: "rm-edge",
        args: "<board> <edge-id>",
        summary: "remove an edge",
    },
    CommandUsage {
        name: "apply",
        args: "<board>",
        summary: "apply the batch {\"ops\": [...]} read from stdin in one request",
    },
    CommandUsage {
        name: "help",
        args: "",
        summary: "print this list",
    },
];

/// The usage of every command, one per line, for an unknown command.
pub(crate) fn all_usage_lines() -> String {
    let mut lines = Vec::with_capacity(COMMANDS.len());
    for (i, command) in COMMANDS.iter().enumerate() {
        let lead = if i == 0 { "usage: " } else { "       " };
        lines.push(format!("{lead}{}", command.synopsis()));
    }
    lines.join("\n")
}

/// The help: what the command is for, then each command with its summary on
/// one line.
pub(crate) fn help_text() -> String {
    let width = COMMANDS
        .iter()
        .map(|command| command.synopsis().len())
        .max()
        .unwrap_or(0);
    let mut text = format!(
        "{PROGRAM}: read and change the boards (.board.json files) in this delta session's \
         working directory\n\n"
    );
    for command in COMMANDS {
        text.push_str(&format!(
            "{:width$}  {}\n",
            command.synopsis(),
            command.summary
        ));
    }
    text.push_str(
        "\n<board> is a path to a .board.json file, relative to the current directory or \
         absolute, inside the session's working directory.\n",
    );
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_help_has_one_line_per_command() {
        let help = help_text();
        for command in COMMANDS {
            let lines: Vec<_> = help
                .lines()
                .filter(|line| line.starts_with(&format!("{} ", command.synopsis())))
                .collect();
            assert_eq!(lines.len(), 1, "{}", command.name);
            assert!(lines[0].ends_with(command.summary));
        }
    }
}
