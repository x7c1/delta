//! How a line names a group, a lane, a node or an edge.

use delta_wire::board_api::{WireEdgeMention, WireGroupMention, WireLaneMention, WireNodeMention};

/// `<id> "<label>"`.
pub(crate) fn group_text(group: &WireGroupMention) -> String {
    format!("{} {:?}", group.id, group.label)
}

/// `<id> "<label>"`.
pub(crate) fn lane_text(lane: &WireLaneMention) -> String {
    format!("{} {:?}", lane.id, lane.label)
}

/// `<id> "<label>"`.
pub(crate) fn node_text(node: &WireNodeMention) -> String {
    format!("{} {:?}", node.id, node.label)
}

/// `<id> "<from>" -> "<to>"`, and `"<label>"` when it has one.
pub(crate) fn edge_text(edge: &WireEdgeMention) -> String {
    format!("{} {}", edge.id, edge_ends_text(edge))
}

/// `"<from>" -> "<to>"`, and `"<label>"` when it has one.
pub(super) fn edge_ends_text(edge: &WireEdgeMention) -> String {
    let mut text = format!("{:?} -> {:?}", edge.from.label, edge.to.label);
    if let Some(label) = &edge.label {
        text.push_str(&format!(" {label:?}"));
    }
    text
}
