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
    use super::*;
    use crate::command::COMMANDS;

    #[test]
    fn the_skill_names_itself_and_lists_every_command() {
        assert!(SKILL.starts_with("---\nname: board\n"), "{SKILL}");
        for command in COMMANDS {
            assert!(
                SKILL.contains(&format!("`{}`", command.synopsis())),
                "the skill lists `{}`",
                command.synopsis()
            );
        }
    }
}
