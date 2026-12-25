//! The board skill: what a Claude session's agent is told about boards and
//! this command.

/// The board skill's `SKILL.md`, which the server installs into every Claude
/// session it launches (in its board plugin, next to `bin/delta-board`).
///
/// Kept in a file of its own (`skill/SKILL.md` in this crate) and embedded at
/// build time, so the text is reviewed like code and ships with the command it
/// describes.
pub const SKILL: &str = include_str!("../skill/SKILL.md");

#[cfg(test)]
mod tests {
    use delta_wire::board_api::WireBoardOpsRequest;

    use super::*;
    use crate::command::{CommandUsage, COMMANDS};

    #[test]
    fn the_skill_names_itself_and_lists_every_command_and_no_other() {
        assert!(SKILL.starts_with("---\nname: board\n"), "{SKILL}");
        let commands = SKILL
            .split_once("\n## Commands\n")
            .and_then(|(_, rest)| rest.split_once("\n## "))
            .expect("the skill has a section of commands")
            .0;
        let listed: Vec<&str> = commands
            .split("\n- `")
            .skip(1)
            .filter_map(|entry| entry.split('`').next())
            .collect();
        let synopses: Vec<String> = COMMANDS.iter().map(CommandUsage::synopsis).collect();
        assert_eq!(listed, synopses);
    }

    #[test]
    fn every_batch_the_skill_shows_is_one_apply_takes() {
        let batches: Vec<&str> = SKILL
            .split("<<'EOF'\n")
            .skip(1)
            .filter_map(|rest| rest.split("\nEOF\n").next())
            .collect();
        assert!(!batches.is_empty());
        for batch in batches {
            if let Err(err) = serde_json::from_str::<WireBoardOpsRequest>(batch) {
                panic!("{err}: {batch}");
            }
        }
    }

    /// The skill's bullet that starts with `start`, up to the next bullet,
    /// with its line breaks and indentation collapsed to single spaces.
    fn bullet(start: &str) -> String {
        let entry = SKILL
            .split("\n- ")
            .find(|entry| entry.starts_with(start))
            .unwrap_or_else(|| panic!("the skill has a bullet starting with {start}"));
        entry.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn the_skill_asks_the_user_where_to_save_a_new_board() {
        let rule = bullet("Before creating a board, ask the user where to save it");
        assert!(rule.contains("propose a path"), "{rule}");
        assert!(
            rule.contains("wait for the answer before running `delta-board create`"),
            "{rule}"
        );
        assert!(
            rule.contains("When the request already names the path, or its directory, do not ask"),
            "{rule}"
        );

        let create = bullet("`delta-board create <board>");
        assert!(
            create.contains("Ask the user for the path first, unless the request names it"),
            "{create}"
        );
    }
}
