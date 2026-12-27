use std::collections::HashMap;

use delta_wire::board_api::{WireBoard, WireBoardGroup};

use super::{push_group, push_label, push_node, Notices};

/// How much further each group is indented than the one it is in.
const GROUP_INDENT: &str = "    ";

/// `show <board>`: the id and title, then how many changes the user made
/// that the agent has not read and how many comment threads await its reply
/// (when there are any), then the groups, each after the one it is in (when
/// there are any), then the lanes with the groups they are in, siblings from
/// left to right (when there are any), then the nodes with the lane or group
/// each is directly in and their notes, then the edges.
pub(crate) fn board_text(board: &WireBoard, notices: Notices) -> String {
    let mut text = format!("board {}  {}\n", board.id, board.title);
    text.push_str(&notices.lines());
    if !board.groups.is_empty() {
        text.push_str("groups:\n");
        push_groups(&mut text, &board.groups);
    }
    if !board.lanes.is_empty() {
        text.push_str("lanes:\n");
        for lane in &board.lanes {
            text.push_str(&format!("{}  {}", lane.id, lane.label));
            push_group(&mut text, lane.group.as_deref());
            text.push('\n');
        }
    }
    text.push_str("nodes:\n");
    for node in &board.nodes {
        push_node(&mut text, node, node.lane.as_deref(), node.group.as_deref());
    }
    text.push_str("edges:\n");
    for edge in &board.edges {
        text.push_str(&format!("{}  {} -> {}", edge.id, edge.from, edge.to));
        push_label(&mut text, edge.label.as_deref());
    }
    text
}

/// Each group on a line of its own, right after the one it is in and indented
/// further than it, siblings in the board's order. The groups still to print
/// are kept in a list rather than on the call stack: a board may nest them
/// deeper than the stack holds.
fn push_groups(text: &mut String, groups: &[WireBoardGroup]) {
    let mut inside: HashMap<Option<&str>, Vec<&WireBoardGroup>> = HashMap::new();
    for group in groups.iter().rev() {
        inside
            .entry(group.group.as_deref())
            .or_default()
            .push(group);
    }
    // The next group to print is the last one, so siblings are held in reverse.
    let mut waiting: Vec<(usize, &WireBoardGroup)> = Vec::new();
    waiting.extend(
        inside
            .remove(&None)
            .into_iter()
            .flatten()
            .map(|group| (0, group)),
    );
    while let Some((depth, group)) = waiting.pop() {
        text.push_str(&GROUP_INDENT.repeat(depth));
        text.push_str(&format!("{}  {}\n", group.id, group.label));
        let held = inside.remove(&Some(group.id.as_str()));
        waiting.extend(held.into_iter().flatten().map(|group| (depth + 1, group)));
    }
}

#[cfg(test)]
mod tests {
    use delta_wire::board_api::FIRST_READ_BOARD_CHANGES;

    use super::super::testing::{board, board_with_groups, board_with_lanes, group};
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
    fn a_board_with_groups_nests_them_and_says_what_is_directly_in_each() {
        assert_eq!(
            board_text(&board_with_groups(), unread(1)),
            "board b-1  Orders\n\
             1 change by the user since you last looked; run delta-board changes\n\
             groups:\n\
             store  Store\n\
             \x20   front  Front\n\
             \x20       till  Till\n\
             \x20   back  Back\n\
             street  Street\n\
             lanes:\n\
             shop  Shop  [group front]\n\
             buyer  Buyer\n\
             nodes:\n\
             customer  Customer  [lane buyer]\n\
             \x20   buys books\n\
             \x20   online\n\
             order  Order  [lane shop]\n\
             book  Book  [group back]\n\
             edges:\n\
             e-1  customer -> order  places\n\
             e-2  order -> book\n"
        );
    }

    #[test]
    fn groups_nested_deeper_than_the_stack_holds_are_printed() {
        const DEPTH: usize = 10_000;
        let mut board = board();
        // The innermost group first, so that each comes before its outer one.
        board.groups = (0..DEPTH)
            .rev()
            .map(|depth| {
                let outer = depth.checked_sub(1).map(|outer| format!("g-{outer}"));
                group(&format!("g-{depth}"), "G", outer.as_deref())
            })
            .collect();
        let text = board_text(&board, Notices::default());
        let mut lines = text.lines().skip(2);
        for depth in 0..DEPTH {
            let (indent, group) = lines.next().unwrap().split_at(depth * 4);
            assert!(indent.bytes().all(|byte| byte == b' '), "{depth}");
            assert_eq!(group, format!("g-{depth}  G"));
        }
        assert_eq!(lines.next(), Some("nodes:"));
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
