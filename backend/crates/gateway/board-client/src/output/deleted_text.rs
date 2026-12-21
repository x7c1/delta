/// `rm-board`: the board deleted, at the path as the agent sees it.
pub(crate) fn deleted_text(shown_path: &str) -> String {
    format!("deleted board at {shown_path}\n")
}
