use delta_wire::board_api::WireBoard;

use super::{push_label, push_node, Notices};
use crate::BoardCliError;

/// `show <board> <node-id>`: how many changes the user made that the agent
/// has not read and how many comment threads await its reply (when there are
/// any), then the node with its note, then each
/// edge touching it, with the id and label of the node at its other end.
pub(crate) fn node_text(
    board: &WireBoard,
    id: &str,
    notices: Notices,
) -> Result<String, BoardCliError> {
    let node = board
        .nodes
        .iter()
        .find(|node| node.id == id)
        .ok_or_else(|| BoardCliError::NoSuchNode { id: id.to_owned() })?;
    let mut text = notices.lines();
    push_node(&mut text, &node.id, &node.label, node.note.as_deref());
    text.push_str("edges:\n");
    let label_of = |id: &str| {
        board
            .nodes
            .iter()
            .find(|node| node.id == id)
            .map_or("", |node| node.label.as_str())
    };
    for edge in &board.edges {
        let (arrow, other) = if edge.from == id {
            ("->", &edge.to)
        } else if edge.to == id {
            ("<-", &edge.from)
        } else {
            continue;
        };
        text.push_str(&format!(
            "{}  {arrow} {other} ({})",
            edge.id,
            label_of(other)
        ));
        push_label(&mut text, edge.label.as_deref());
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::super::testing::board;
    use super::*;

    #[test]
    fn a_node_lists_the_edges_touching_it() {
        assert_eq!(
            node_text(&board(), "order", Notices::default()).unwrap(),
            "order  Order\n\
             edges:\n\
             e-1  <- customer (Customer)  places\n\
             e-2  -> book (Book)\n"
        );
        assert!(matches!(
            node_text(&board(), "ghost", Notices::default()),
            Err(BoardCliError::NoSuchNode { .. })
        ));
        assert!(node_text(
            &board(),
            "order",
            Notices {
                unread_changes: 2,
                awaiting_replies: 0
            }
        )
        .unwrap()
        .starts_with(
            "2 changes by the user since you last looked; run delta-board changes\norder  Order\n"
        ));
    }
}
