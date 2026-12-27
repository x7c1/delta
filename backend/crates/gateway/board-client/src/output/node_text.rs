use delta_wire::board_api::WireBoard;

use super::{push_label, push_node, Notices};
use crate::BoardCliError;

/// `show <board> <node-id>`: how many changes the user made that the agent
/// has not read and how many comment threads await its reply (when there are
/// any), then the node with its lane (`[lane <id> (<label>)]`), its group
/// (`[group <id> (<label>)]`, its lane's when it is in a lane) and its note,
/// then each edge touching it, with the id and label of the node at its other
/// end.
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
    let lane = node
        .lane
        .as_deref()
        .and_then(|id| board.lanes.iter().find(|lane| lane.id == id));
    let group = lane
        .map_or(node.group.as_deref(), |lane| lane.group.as_deref())
        .and_then(|id| board.groups.iter().find(|group| group.id == id));
    push_node(
        &mut text,
        node,
        lane.map(|lane| format!("{} ({})", lane.id, lane.label))
            .as_deref(),
        group
            .map(|group| format!("{} ({})", group.id, group.label))
            .as_deref(),
    );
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
    use super::super::testing::{board, board_with_groups, board_with_lanes};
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

    #[test]
    fn a_node_in_a_lane_names_the_lane_with_its_label() {
        let board = board_with_lanes();
        assert_eq!(
            node_text(&board, "customer", Notices::default()).unwrap(),
            "customer  Customer  [lane buyer (Buyer)]\n\
             \x20   buys books\n\
             \x20   online\n\
             edges:\n\
             e-1  -> order (Order)  places\n"
        );
        // A node in no lane, on a board with lanes.
        assert_eq!(
            node_text(&board, "book", Notices::default()).unwrap(),
            "book  Book\n\
             edges:\n\
             e-2  <- order (Order)\n"
        );
    }

    #[test]
    fn a_node_names_the_group_it_or_its_lane_is_in() {
        let board = board_with_groups();
        let first_line = |id| {
            let text = node_text(&board, id, Notices::default()).unwrap();
            text.lines().next().unwrap().to_owned()
        };
        assert_eq!(first_line("book"), "book  Book  [group back (Back)]");
        assert_eq!(
            first_line("order"),
            "order  Order  [lane shop (Shop)]  [group front (Front)]"
        );
        // A lane in no group.
        assert_eq!(
            first_line("customer"),
            "customer  Customer  [lane buyer (Buyer)]"
        );
    }
}
