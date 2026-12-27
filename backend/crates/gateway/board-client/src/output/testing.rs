//! Test helpers shared by the output submodules.

use delta_wire::board_api::{
    WireBoard, WireBoardEdge, WireBoardGroup, WireBoardLane, WireBoardNode,
};

/// A board with a noted node, an edge with a label and one without.
pub(super) fn board() -> WireBoard {
    let node = |id: &str, label: &str, note: Option<&str>| WireBoardNode {
        id: id.into(),
        label: label.into(),
        note: note.map(Into::into),
        lane: None,
        group: None,
    };
    let edge = |id: &str, from: &str, to: &str, label: Option<&str>| WireBoardEdge {
        id: id.into(),
        from: from.into(),
        to: to.into(),
        label: label.map(Into::into),
    };
    WireBoard {
        id: "b-1".into(),
        title: "Orders".into(),
        groups: vec![],
        lanes: vec![],
        nodes: vec![
            node("customer", "Customer", Some("buys books\nonline")),
            node("order", "Order", None),
            node("book", "Book", None),
        ],
        edges: vec![
            edge("e-1", "customer", "order", Some("places")),
            edge("e-2", "order", "book", None),
        ],
    }
}

/// [`board`] with two lanes, a node in each and one in none.
pub(super) fn board_with_lanes() -> WireBoard {
    let lane = |id: &str, label: &str| WireBoardLane {
        id: id.into(),
        label: label.into(),
        group: None,
    };
    let mut board = board();
    board.lanes = vec![lane("shop", "Shop"), lane("buyer", "Buyer")];
    board.nodes[0].lane = Some("buyer".into());
    board.nodes[1].lane = Some("shop".into());
    board
}

/// [`board_with_lanes`] with nested groups, some listed before the one they
/// are in: a lane in one, a node directly in another, the rest in none.
pub(super) fn board_with_groups() -> WireBoard {
    let mut board = board_with_lanes();
    board.groups = vec![
        group("till", "Till", Some("front")),
        group("front", "Front", Some("store")),
        group("store", "Store", None),
        group("street", "Street", None),
        group("back", "Back", Some("store")),
    ];
    board.lanes[0].group = Some("front".into());
    board.nodes[2].group = Some("back".into());
    board
}

/// A group, directly in `outer` when one is given.
pub(super) fn group(id: &str, label: &str, outer: Option<&str>) -> WireBoardGroup {
    WireBoardGroup {
        id: id.into(),
        label: label.into(),
        group: outer.map(Into::into),
    }
}
