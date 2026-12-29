//! A board with groups in it, and what the tests ask of it.

use super::CountingMint;
use crate::board::*;

/// Groups, one inside another: `rack` (Rack) in `subnet` (Subnet) in `vpc`
/// (VPC), which the list has last.
///
/// Lanes `shop` (Shop) and `depot` (Depot) in `subnet`, `web` (Web) and `road`
/// (Road) in `vpc`, `yard` (Yard) in none, mixed up in the list.
///
/// Nodes `api` in `subnet`, `db` in `vpc`, `pick` in the lane `shop`, `ship` in
/// the lane `yard`, `idea` in nothing.
pub(crate) fn sample() -> Board {
    let group = |id: &str, label: &str, outer: Option<&str>| Group {
        id: id.into(),
        label: label.to_owned(),
        group: outer.map(GroupId::from),
    };
    let lane = |id: &str, label: &str, group: Option<&str>| Lane {
        id: id.into(),
        label: label.to_owned(),
        group: group.map(GroupId::from),
    };
    let node = |id: &str, label: &str, lane: Option<&str>, group: Option<&str>| Node {
        id: id.into(),
        label: label.to_owned(),
        note: None,
        lane: lane.map(LaneId::from),
        group: group.map(GroupId::from),
    };
    Board {
        id: "b-1".into(),
        title: "Network".to_owned(),
        groups: vec![
            group("rack", "Rack", Some("subnet")),
            group("subnet", "Subnet", Some("vpc")),
            group("vpc", "VPC", None),
        ],
        lanes: vec![
            lane("shop", "Shop", Some("subnet")),
            lane("web", "Web", Some("vpc")),
            lane("depot", "Depot", Some("subnet")),
            lane("yard", "Yard", None),
            lane("road", "Road", Some("vpc")),
        ],
        nodes: vec![
            node("api", "API", None, Some("subnet")),
            node("db", "DB", None, Some("vpc")),
            node("pick", "Pick", Some("shop"), None),
            node("ship", "Ship", Some("yard"), None),
            node("idea", "Idea", None, None),
        ],
        edges: vec![],
    }
}

/// Applies `ops` to the sample; the result must be a valid board.
pub(crate) fn apply(ops: &[BoardOp]) -> (Board, Vec<Applied>, Vec<OpDescription>) {
    let answer = sample().apply_described(ops, &mut CountingMint(0)).unwrap();
    answer.0.validate().unwrap();
    answer
}

/// Why the one operation `op` is refused on the sample.
pub(crate) fn refusal(op: BoardOp) -> BoardError {
    match sample().apply(&[op], &mut CountingMint(0)).unwrap_err() {
        BoardError::InOperation { index: 0, cause } => *cause,
        other => panic!("expected InOperation, got {other:?}"),
    }
}

pub(crate) fn mention(id: &str, label: &str) -> GroupMention {
    GroupMention {
        id: id.into(),
        label: label.to_owned(),
    }
}

/// The change from the group `from` to `to`, each its id and label.
pub(crate) fn moved(from: Option<(&str, &str)>, to: Option<(&str, &str)>) -> GroupChange {
    let named = |group: Option<(&str, &str)>| group.map(|(id, label)| mention(id, label));
    GroupChange::Moved {
        from: named(from),
        to: named(to),
    }
}

/// The lanes directly in `group`, left to right.
pub(crate) fn lanes_in<'a>(board: &'a Board, group: Option<&str>) -> Vec<&'a str> {
    let group = group.map(GroupId::from);
    board
        .lanes
        .iter()
        .filter(|lane| lane.group == group)
        .map(|lane| lane.id.as_str())
        .collect()
}

/// The lane and the group a node is in.
pub(crate) fn place_of<'a>(board: &'a Board, node: &str) -> (Option<&'a str>, Option<&'a str>) {
    let node = board.node(&node.into()).expect("the node is on the board");
    (
        node.lane.as_ref().map(LaneId::as_str),
        node.group.as_ref().map(GroupId::as_str),
    )
}
