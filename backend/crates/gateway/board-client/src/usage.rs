//! The commands' usage lines and the help text, rendered from the commands'
//! descriptions ([`COMMANDS`]).

use crate::command::{CommandUsage, COMMANDS};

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

    /// The whole help text, so that a change to any command's description
    /// shows here.
    #[test]
    fn the_help_text_reads_in_full() {
        let expected = "\
delta-board: read and change the boards (.board.json files) in this delta session's working directory

delta-board list                                                                                                                                      list the boards under the session's working directory
delta-board create <board> --title <text>                                                                                                             create an empty board
delta-board show <board> [<node-id>]                                                                                                                  print a board, or one node and the edges touching it
delta-board changes <board> [--all]                                                                                                                   print what the user changed on a board since you last looked (--all: yours too)
delta-board comments <board> [--all]                                                                                                                  list the comment threads on a board's nodes, edges, lanes and groups, those awaiting your reply first (--all: those the user resolved too)
delta-board comment <board> <node-edge-lane-or-group-id> --body <text> [--node | --edge | --lane | --group]                                           start a comment thread on a node, edge, lane or group
delta-board thread <board> <thread-id> [--all]                                                                                                        print a comment thread from your last comment on (--all: from the start)
delta-board reply <board> <thread-id> --body <text>                                                                                                   reply in a comment thread
delta-board set-board <board> --title <text>                                                                                                          change a board's title
delta-board rm-board <board>                                                                                                                          delete a board's file, only when the user asks for it
delta-board add-group <board> --label <text> [--id <id>] [--before <group-id>] [--group <group-id>]                                                   add a group, after its siblings or before another, inside another with --group
delta-board set-group <board> <group-id> [--label <text>] [--group <group-id> | --no-group]                                                           rename a group, put it in another group, or take it out of all groups
delta-board rm-group <board> <group-id>                                                                                                               remove a group, leaving what was in it in the group around it, if any
delta-board add-lane <board> --label <text> [--id <id>] [--before <lane-id>] [--group <group-id>]                                                     add a lane, at the right end or before another lane, in a group with --group
delta-board set-lane <board> <lane-id> [--label <text>] [--before <lane-id> | --last] [--group <group-id> | --no-group]                               rename a lane, move it before another lane or to the right end, or change its group
delta-board rm-lane <board> <lane-id>                                                                                                                 remove a lane, leaving its nodes in the group it was in, if any
delta-board add-node <board> --label <text> [--id <id>] [--note <text>] [--lane <lane-id> | --group <group-id>]                                       add a node, in a lane or in a group if one is given
delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note] [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]  change a node's label or note, or the lane or group it is in
delta-board rm-node <board> <node-id>                                                                                                                 remove a node and every edge touching it
delta-board add-edge <board> --from <id> --to <id> [--id <id>] [--label <text>]                                                                       add an edge between two nodes
delta-board set-edge <board> <edge-id> [--label <text> | --no-label] [--from <id>] [--to <id>]                                                        change or clear an edge's label, or move its ends
delta-board rm-edge <board> <edge-id>                                                                                                                 remove an edge
delta-board apply <board>                                                                                                                             apply the batch {\"ops\": [...]} read from stdin in one request
delta-board help                                                                                                                                      print this list

<board> is a path to a .board.json file, relative to the current directory or absolute, inside the session's working directory.
";
        assert_eq!(help_text(), expected);
    }

    /// Every command's usage line and summary, in full.
    #[test]
    fn the_usage_lines_and_summaries_read_in_full() {
        assert_eq!(
            all_usage_lines(),
            "usage: delta-board list
       delta-board create <board> --title <text>
       delta-board show <board> [<node-id>]
       delta-board changes <board> [--all]
       delta-board comments <board> [--all]
       delta-board comment <board> <node-edge-lane-or-group-id> --body <text> [--node | --edge | --lane | --group]
       delta-board thread <board> <thread-id> [--all]
       delta-board reply <board> <thread-id> --body <text>
       delta-board set-board <board> --title <text>
       delta-board rm-board <board>
       delta-board add-group <board> --label <text> [--id <id>] [--before <group-id>] [--group <group-id>]
       delta-board set-group <board> <group-id> [--label <text>] [--group <group-id> | --no-group]
       delta-board rm-group <board> <group-id>
       delta-board add-lane <board> --label <text> [--id <id>] [--before <lane-id>] [--group <group-id>]
       delta-board set-lane <board> <lane-id> [--label <text>] [--before <lane-id> | --last] [--group <group-id> | --no-group]
       delta-board rm-lane <board> <lane-id>
       delta-board add-node <board> --label <text> [--id <id>] [--note <text>] [--lane <lane-id> | --group <group-id>]
       delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note] [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]
       delta-board rm-node <board> <node-id>
       delta-board add-edge <board> --from <id> --to <id> [--id <id>] [--label <text>]
       delta-board set-edge <board> <edge-id> [--label <text> | --no-label] [--from <id>] [--to <id>]
       delta-board rm-edge <board> <edge-id>
       delta-board apply <board>
       delta-board help"
        );
        let summaries: Vec<(&str, &str)> = COMMANDS
            .iter()
            .map(|command| (command.name, command.summary))
            .collect();
        assert_eq!(
            summaries,
            [
                ("list", "list the boards under the session's working directory"),
                ("create", "create an empty board"),
                ("show", "print a board, or one node and the edges touching it"),
                ("changes", "print what the user changed on a board since you last looked (--all: yours too)"),
                ("comments", "list the comment threads on a board's nodes, edges, lanes and groups, those awaiting your reply first (--all: those the user resolved too)"),
                ("comment", "start a comment thread on a node, edge, lane or group"),
                ("thread", "print a comment thread from your last comment on (--all: from the start)"),
                ("reply", "reply in a comment thread"),
                ("set-board", "change a board's title"),
                ("rm-board", "delete a board's file, only when the user asks for it"),
                ("add-group", "add a group, after its siblings or before another, inside another with --group"),
                ("set-group", "rename a group, put it in another group, or take it out of all groups"),
                ("rm-group", "remove a group, leaving what was in it in the group around it, if any"),
                ("add-lane", "add a lane, at the right end or before another lane, in a group with --group"),
                ("set-lane", "rename a lane, move it before another lane or to the right end, or change its group"),
                ("rm-lane", "remove a lane, leaving its nodes in the group it was in, if any"),
                ("add-node", "add a node, in a lane or in a group if one is given"),
                ("set-node", "change a node's label or note, or the lane or group it is in"),
                ("rm-node", "remove a node and every edge touching it"),
                ("add-edge", "add an edge between two nodes"),
                ("set-edge", "change or clear an edge's label, or move its ends"),
                ("rm-edge", "remove an edge"),
                ("apply", "apply the batch {\"ops\": [...]} read from stdin in one request"),
                ("help", "print this list"),
            ]
        );
    }

    #[test]
    fn the_guide_lists_every_command_and_no_other() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../docs/guides/board-cli.md");
        let guide = std::fs::read_to_string(&path)
            .unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display()));
        let listed: Vec<&str> = guide
            .split_once("\n## Commands\n\n```text\n")
            .and_then(|(_, rest)| rest.split_once("```"))
            .expect("the guide has a block of commands under `## Commands`")
            .0
            .lines()
            .collect();
        let synopses: Vec<String> = COMMANDS.iter().map(CommandUsage::synopsis).collect();
        assert_eq!(listed, synopses);
    }
}
