use delta_wire::board_api::WireBoard;

use super::{push_label, push_node, Notices};

/// `show <board>`: the id and title, then how many changes the user made
/// that the agent has not read and how many comment threads await its reply
/// (when there are any), then the lanes from left to right (when there are
/// any), then the nodes with their lanes and notes, then the edges.
pub(crate) fn board_text(board: &WireBoard, notices: Notices) -> String {
    let mut text = format!("board {}  {}\n", board.id, board.title);
    text.push_str(&notices.lines());
    if !board.lanes.is_empty() {
        text.push_str("lanes:\n");
        for lane in &board.lanes {
            text.push_str(&format!("{}  {}\n", lane.id, lane.label));
        }
    }
    text.push_str("nodes:\n");
    for node in &board.nodes {
        push_node(&mut text, node, node.lane.as_deref());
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
    use delta_wire::board_api::FIRST_READ_BOARD_CHANGES;

    use super::super::testing::{board, board_with_lanes};
    use super::*;

    #[test]
    fn a_board_lists_its_nodes_then_its_edges() {
        assert_eq!(
            board_text(&board(), Notices::default()),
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
    fn a_board_with_lanes_lists_them_in_order_and_each_nodes_lane() {
        assert_eq!(
            board_text(&board_with_lanes(), Notices::default()),
            "board b-1  Orders\n\
             lanes:\n\
             shop  Shop\n\
             buyer  Buyer\n\
             nodes:\n\
             customer  Customer  [lane buyer]\n\
             \x20   buys books\n\
             \x20   online\n\
             order  Order  [lane shop]\n\
             book  Book\n\
             edges:\n\
             e-1  customer -> order  places\n\
             e-2  order -> book\n"
        );
    }

    #[test]
    fn unread_changes_are_counted_after_the_title() {
        let text = board_text(&board(), unread(3));
        assert!(
            text.starts_with(
                "board b-1  Orders\n\
                 3 changes by the user since you last looked; run delta-board changes\n\
                 nodes:\n"
            ),
            "{text}"
        );
        assert!(board_text(&board(), unread(1))
            .contains("\n1 change by the user since you last looked; run delta-board changes\n"));
    }

    #[test]
    fn an_unread_count_past_what_changes_first_prints_is_capped() {
        let past = u32::try_from(FIRST_READ_BOARD_CHANGES + 1).unwrap();
        assert!(board_text(&board(), unread(past)).contains(
            "\n100+ changes by the user since you last looked; run delta-board changes\n"
        ));
        let at = u32::try_from(FIRST_READ_BOARD_CHANGES).unwrap();
        assert!(board_text(&board(), unread(at)).contains(
            "\n100 changes by the user since you last looked; run delta-board changes\n"
        ));
    }

    #[test]
    fn threads_awaiting_a_reply_are_counted_after_unread_changes() {
        let notices = |awaiting_replies| Notices {
            unread_changes: 2,
            awaiting_replies,
        };
        assert!(board_text(&board(), notices(1)).starts_with(
            "board b-1  Orders\n\
             2 changes by the user since you last looked; run delta-board changes\n\
             1 comment thread awaits your reply; run delta-board comments\n\
             nodes:\n"
        ));
        assert!(board_text(&board(), notices(3))
            .contains("\n3 comment threads await your reply; run delta-board comments\n"));
    }

    fn unread(unread_changes: u32) -> Notices {
        Notices {
            unread_changes,
            awaiting_replies: 0,
        }
    }
}
