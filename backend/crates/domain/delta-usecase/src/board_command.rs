//! Which sessions get Delta's board command.

use delta_model::AgentProvider;

/// Whether `provider`'s sessions get the `delta-board` command and the board
/// credential it calls Delta with, and so whether their agent can read the
/// comments a person writes on a board.
///
/// Delta hands the command to the sessions it launches in a pane, through the
/// board plugin it passes to `claude` (`--plugin-dir`) and the credentials
/// file the pane's environment names; the launch dispatch reserves that path
/// for [`AgentProvider::Claude`]. Every other provider is adapter-backed and
/// is started without either. Both the launch, which issues the credential,
/// and the board API, which tells the agent of a person's comment, decide by
/// this one rule.
pub fn gets_board_command(provider: AgentProvider) -> bool {
    match provider {
        AgentProvider::Claude => true,
        AgentProvider::Codex => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_claude_sessions_get_the_board_command() {
        assert!(gets_board_command(AgentProvider::Claude));
        assert!(!gets_board_command(AgentProvider::Codex));
    }
}
