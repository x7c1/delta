use delta_wire::board_api::WireBoard;

use super::{push_label, push_node, unread_line};

/// `show <board>`: the id and title, then how many changes the user made
/// that the agent has not read (when there are any), then the nodes with
/// their notes, then the edges.
pub(crate) fn board_text(board: &WireBoard, unread: u32) -> String {
    let mut text = format!("board {}  {}\n", board.id, board.title);
    if let Some(line) = unread_line(unread) {
        text.push_str(&line);
    }
    text.push_str("nodes:\n");
    for node in &board.nodes {
        push_node(&mut text, &node.id, &node.label, node.note.as_deref());
    }
    text.push_str("edges:\n");
    for edge in &board.edges {
        text.push_str(&format!("{}  {} -> {}", edge.id, edge.from, edge.to));
        push_label(&mut text, edge.label.as_deref());
    }
    text
}

#[cfg(test)]
mod tests {
    use super::super::testing::board;
    use super::*;

    #[test]
    fn a_board_lists_its_nodes_then_its_edges() {
        assert_eq!(
            board_text(&board(), 0),
            "board b-1  Orders\n\
             nodes:\n\
             customer  Customer\n\
             \x20   buys books\n\
             \x20   online\n\
             order  Order\n\
             book  Book\n\
             edges:\n\
             e-1  customer -> order  places\n\
             e-2  order -> book\n"
        );
    }

    #[test]
    fn unread_changes_are_counted_after_the_title() {
        let text = board_text(&board(), 3);
        assert!(
            text.starts_with(
                "board b-1  Orders\n\
                 3 changes by the user since you last looked; run delta-board changes\n\
                 nodes:\n"
            ),
            "{text}"
        );
        assert!(board_text(&board(), 1)
            .contains("\n1 change by the user since you last looked; run delta-board changes\n"));
    }
}
