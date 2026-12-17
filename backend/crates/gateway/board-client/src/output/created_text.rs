use delta_wire::board_api::WireBoard;

/// `create`: the new board.
pub(crate) fn created_text(board: &WireBoard, shown_path: &str) -> String {
    format!(
        "created board {}  {}  at {shown_path}\n",
        board.id, board.title
    )
}
