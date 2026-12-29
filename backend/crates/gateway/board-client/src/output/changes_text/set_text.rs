//! What a change of a group, a lane or a node did, as one sentence.

use delta_wire::board_api::{
    WireGroupChange, WireGroupMention, WireLaneChange, WireLaneMention, WireLaneMove,
    WireNodeMention, WireNoteChange,
};

use super::{in_a_row, node_text};

/// How something went `from` one container to another, each as a line names it
/// (`lane "Shop"`): `from … to …`, `out of …` or `to …`; `None` when it did
/// not move.
fn way_text(from: Option<String>, to: Option<String>) -> Option<String> {
    match (from, to) {
        (Some(from), Some(to)) => Some(format!("from {from} to {to}")),
        (Some(from), None) => Some(format!("out of {from}")),
        (None, Some(to)) => Some(format!("to {to}")),
        (None, None) => None,
    }
}

/// The groups of a change of group, as [`way_text`] takes them; none for a
/// change that kept it.
fn group_ends(change: &WireGroupChange) -> (Option<String>, Option<String>) {
    let named =
        |group: &Option<WireGroupMention>| group.as_ref().map(|it| format!("group {:?}", it.label));
    match change {
        WireGroupChange::Kept => (None, None),
        WireGroupChange::Moved { from, to } => (named(from), named(to)),
    }
}

/// The lanes of a node's change of lane, as [`way_text`] takes them; none for a
/// change that kept it.
fn lane_ends(change: &WireLaneChange) -> (Option<String>, Option<String>) {
    let named =
        |lane: &Option<WireLaneMention>| lane.as_ref().map(|it| format!("lane {:?}", it.label));
    match change {
        WireLaneChange::Kept => (None, None),
        WireLaneChange::Moved { from, to } => (named(from), named(to)),
    }
}

/// What a change of a group did, as one sentence.
pub(super) fn group_set_text(
    group: &WireGroupMention,
    renamed_from: Option<&str>,
    outer: &WireGroupChange,
) -> String {
    let (from, to) = group_ends(outer);
    renamed_and_moved(
        "group",
        &group.id,
        &group.label,
        renamed_from,
        way_text(from, to),
    )
}

/// What a change of a lane did, as one sentence. A lane that changed group is
/// at the right end of its new siblings unless the sentence says otherwise, as
/// an added one is.
pub(super) fn lane_set_text(
    lane: &WireLaneMention,
    renamed_from: Option<&str>,
    moved: &WireLaneMove,
    group: &WireGroupChange,
) -> String {
    let (from, to) = group_ends(group);
    let way = way_text(from, to);
    let place = match moved {
        WireLaneMove::Kept => None,
        WireLaneMove::Before { lane } => Some(format!("before lane {:?}", lane.label)),
        WireLaneMove::ToRightEnd if way.is_some() => None,
        WireLaneMove::ToRightEnd => Some("to the right end".to_owned()),
    };
    let way: Vec<String> = way.into_iter().chain(place).collect();
    let way = (!way.is_empty()).then(|| way.join(" "));
    renamed_and_moved("lane", &lane.id, &lane.label, renamed_from, way)
}

/// What a change of the `kind` `id`, called `label` now, did to its name and
/// its place, as one sentence.
fn renamed_and_moved(
    kind: &str,
    id: &str,
    label: &str,
    renamed_from: Option<&str>,
    way: Option<String>,
) -> String {
    match (renamed_from, way) {
        (Some(old), None) => format!("renamed {kind} {id} {old:?} -> {label:?}"),
        (Some(old), Some(way)) => {
            format!("renamed {kind} {id} {old:?} -> {label:?} and moved it {way}")
        }
        (None, Some(way)) => format!("moved {kind} {id} {label:?} {way}"),
        (None, None) => format!("set {kind} {id} {label:?} without changing it"),
    }
}

/// What a change of a node did, as one sentence: the first thing that changed
/// names the node, and the others follow it as "it". Going between a lane and
/// a group is one move.
pub(super) fn node_set_text(
    node: &WireNodeMention,
    renamed_from: Option<&str>,
    note: &WireNoteChange,
    lane: &WireLaneChange,
    group: &WireGroupChange,
) -> String {
    let mut clauses = Vec::new();
    if let Some(old) = renamed_from {
        clauses.push(format!(
            "renamed node {} {old:?} -> {:?}",
            node.id, node.label
        ));
    }
    let (from_lane, to_lane) = lane_ends(lane);
    let (from_group, to_group) = group_ends(group);
    if let Some(way) = way_text(from_lane.or(from_group), to_lane.or(to_group)) {
        let named = match clauses.as_slice() {
            [] => format!("node {}", node_text(node)),
            _ => "it".to_owned(),
        };
        clauses.push(format!("moved {named} {way}"));
    }
    let whose_note = match clauses.as_slice() {
        [] => format!("the note of node {}", node_text(node)),
        _ => "its note".to_owned(),
    };
    match note {
        WireNoteChange::Kept => {}
        WireNoteChange::Set { text } => clauses.push(format!("set {whose_note} to {text:?}")),
        WireNoteChange::Cleared => clauses.push(format!("cleared {whose_note}")),
    }
    if clauses.is_empty() {
        format!("set node {} without changing it", node_text(node))
    } else {
        in_a_row(&clauses)
    }
}
