use delta_wire::board_api::WireBoard;

use super::{push_label, push_node};

/// `show <board>`: the id and title, then the nodes with their notes, then
/// the edges.
pub(crate) fn board_text(board: &WireBoard) -> String {
    let mut text = format!("board {}  {}\n", board.id, board.title);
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
            board_text(&board()),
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
}
