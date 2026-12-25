//! Test helpers shared by the output submodules.

use delta_wire::board_api::{WireBoard, WireBoardEdge, WireBoardNode};

/// A board with a noted node, an edge with a label and one without.
pub(super) fn board() -> WireBoard {
    let node = |id: &str, label: &str, note: Option<&str>| WireBoardNode {
        id: id.into(),
        label: label.into(),
        note: note.map(Into::into),
        lane: None,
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
