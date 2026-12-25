use delta_wire::board_api::{
    WireBoardChange, WireBoardChangeOp, WireBoardChangesResponse, WireEdgeMention, WireLaneChange,
    WireLaneMention, WireLaneMove, WireNodeMention, WireNoteChange,
};
use delta_wire::WireBoardChangeAuthor;

/// `changes <board>`: one line per recorded operation, oldest first, each
/// naming who made it and what it did with the labels it touched, so that it
/// reads without the board at hand.
pub(crate) fn changes_text(response: &WireBoardChangesResponse, all: bool) -> String {
    if response.changes.is_empty() {
        return if all {
            "no changes since you last looked\n".to_owned()
        } else {
            "no changes by the user since you last looked\n".to_owned()
        };
    }
    let mut text = String::new();
    if response.truncated {
        text.push_str("older changes were left out; these are the newest\n");
    }
    for change in &response.changes {
        text.push_str(&change_line(change));
        text.push('\n');
    }
    text
}

/// `<author>  <what it did>`.
fn change_line(change: &WireBoardChange) -> String {
    let author = match change.author {
        WireBoardChangeAuthor::Person => "person",
        WireBoardChangeAuthor::Agent => "agent ",
    };
    format!("{author}  {}", what_it_did(&change.op))
}

fn what_it_did(op: &WireBoardChangeOp) -> String {
    match op {
        WireBoardChangeOp::LaneAdded { lane, before } => {
            let mut line = format!("added lane {}", lane_text(lane));
            if let Some(before) = before {
                line.push_str(&format!(" before lane {:?}", before.label));
            }
            line
        }
        WireBoardChangeOp::LaneSet {
            lane,
            renamed_from,
            moved,
        } => lane_set_text(lane, renamed_from.as_deref(), moved),
        WireBoardChangeOp::LaneRemoved { lane, nodes } => {
            let mut line = format!("removed lane {}", lane_text(lane));
            if !nodes.is_empty() {
                let noun = if nodes.len() == 1 { "node" } else { "nodes" };
                let nodes: Vec<String> = nodes.iter().map(node_text).collect();
                line.push_str(&format!(
                    " (leaving {noun} {} in no lane)",
                    nodes.join(", ")
                ));
            }
            line
        }
        WireBoardChangeOp::NodeAdded { node, note, lane } => {
            let mut line = format!("added node {}", node_text(node));
            if let Some(lane) = lane {
                line.push_str(&format!(" in lane {:?}", lane.label));
            }
            if let Some(note) = note {
                line.push_str(&format!(" with note {note:?}"));
            }
            line
        }
        WireBoardChangeOp::NodeSet {
            node,
            renamed_from,
            note,
            lane,
        } => node_set_text(node, renamed_from.as_deref(), note, lane),
        WireBoardChangeOp::NodeRemoved { node, edges } => {
            let mut line = format!("removed node {}", node_text(node));
            if !edges.is_empty() {
                let noun = if edges.len() == 1 { "edge" } else { "edges" };
                let ends: Vec<String> = edges
                    .iter()
                    .map(|edge| format!("{} {}", edge.id, other_end(edge, node)))
                    .collect();
                line.push_str(&format!(" (and {noun} {})", ends.join(", ")));
            }
            line
        }
        WireBoardChangeOp::EdgeAdded { edge } => format!("added edge {}", edge_text(edge)),
        WireBoardChangeOp::EdgeSet {
            edge,
            old_label,
            old_from,
            old_to,
        } => {
            if old_from.is_some() || old_to.is_some() {
                let was = WireEdgeMention {
                    id: edge.id.clone(),
                    from: old_from.clone().unwrap_or_else(|| edge.from.clone()),
                    to: old_to.clone().unwrap_or_else(|| edge.to.clone()),
                    label: old_label.clone(),
                };
                format!(
                    "moved edge {} (was {})",
                    edge_text(edge),
                    edge_ends_text(&was)
                )
            } else if old_label == &edge.label {
                format!("set edge {} without changing it", edge_text(edge))
            } else {
                let mut line = match &edge.label {
                    Some(_) => format!("labeled edge {}", edge_text(edge)),
                    None => format!("cleared the label of edge {}", edge_text(edge)),
                };
                if let Some(old) = old_label {
                    line.push_str(&format!(" (was {old:?})"));
                }
                line
            }
        }
        WireBoardChangeOp::EdgeRemoved { edge } => format!("removed edge {}", edge_text(edge)),
        WireBoardChangeOp::BoardSet {
            title,
            renamed_from,
        } => match renamed_from {
            Some(old) => format!("retitled the board {old:?} -> {title:?}"),
            None => format!("set the board's title {title:?} without changing it"),
        },
    }
}

/// What a change of a lane did, as one sentence.
fn lane_set_text(
    lane: &WireLaneMention,
    renamed_from: Option<&str>,
    moved: &WireLaneMove,
) -> String {
    let place = match moved {
        WireLaneMove::Kept => None,
        WireLaneMove::Before { lane } => Some(format!("before lane {:?}", lane.label)),
        WireLaneMove::ToRightEnd => Some("to the right end".to_owned()),
    };
    match (renamed_from, place) {
        (Some(old), None) => format!("renamed lane {} {old:?} -> {:?}", lane.id, lane.label),
        (Some(old), Some(place)) => format!(
            "renamed lane {} {old:?} -> {:?} and moved it {place}",
            lane.id, lane.label
        ),
        (None, Some(place)) => format!("moved lane {} {place}", lane_text(lane)),
        (None, None) => format!("set lane {} without changing it", lane_text(lane)),
    }
}

/// What a change of a node did, as one sentence: the first thing that changed
/// names the node, and the others follow it as "it".
fn node_set_text(
    node: &WireNodeMention,
    renamed_from: Option<&str>,
    note: &WireNoteChange,
    lane: &WireLaneChange,
) -> String {
    let mut clauses = Vec::new();
    if let Some(old) = renamed_from {
        clauses.push(format!(
            "renamed node {} {old:?} -> {:?}",
            node.id, node.label
        ));
    }
    let named = |clauses: &[String]| match clauses {
        [] => format!("node {}", node_text(node)),
        _ => "it".to_owned(),
    };
    if let WireLaneChange::Moved { from, to } = lane {
        let way = match (from, to) {
            (Some(from), Some(to)) => {
                format!("from lane {:?} to lane {:?}", from.label, to.label)
            }
            (Some(from), None) => format!("out of lane {:?}", from.label),
            (None, Some(to)) => format!("to lane {:?}", to.label),
            (None, None) => "from no lane to no lane".to_owned(),
        };
        clauses.push(format!("moved {} {way}", named(&clauses)));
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
    match clauses.split_last() {
        None => format!("set node {} without changing it", node_text(node)),
        Some((only, [])) => only.clone(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
    }
}

/// `<id> "<label>"`.
pub(super) fn lane_text(lane: &WireLaneMention) -> String {
    format!("{} {:?}", lane.id, lane.label)
}

/// `<id> "<label>"`.
pub(super) fn node_text(node: &WireNodeMention) -> String {
    format!("{} {:?}", node.id, node.label)
}

/// `<id> "<from>" -> "<to>"`, and `"<label>"` when it has one.
pub(super) fn edge_text(edge: &WireEdgeMention) -> String {
    format!("{} {}", edge.id, edge_ends_text(edge))
}

/// `"<from>" -> "<to>"`, and `"<label>"` when it has one.
fn edge_ends_text(edge: &WireEdgeMention) -> String {
    let mut text = format!("{:?} -> {:?}", edge.from.label, edge.to.label);
    if let Some(label) = &edge.label {
        text.push_str(&format!(" {label:?}"));
    }
    text
}

/// Where an edge of a removed node led: `to "<label>"`, `from "<label>"`, or
/// `to itself`.
fn other_end(edge: &WireEdgeMention, node: &WireNodeMention) -> String {
    if edge.from.id == node.id && edge.to.id == node.id {
        "to itself".to_owned()
    } else if edge.from.id == node.id {
        format!("to {:?}", edge.to.label)
    } else {
        format!("from {:?}", edge.from.label)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str, label: &str) -> WireNodeMention {
        WireNodeMention {
            id: id.into(),
            label: label.into(),
        }
    }

    fn edge(
        id: &str,
        from: (&str, &str),
        to: (&str, &str),
        label: Option<&str>,
    ) -> WireEdgeMention {
        WireEdgeMention {
            id: id.into(),
            from: node(from.0, from.1),
            to: node(to.0, to.1),
            label: label.map(Into::into),
        }
    }

    fn by(author: WireBoardChangeAuthor, op: WireBoardChangeOp) -> WireBoardChange {
        WireBoardChange {
            author,
            recorded_at: "2026-12-19T00:00:00Z".into(),
            op,
        }
    }

    fn person(op: WireBoardChangeOp) -> WireBoardChange {
        by(WireBoardChangeAuthor::Person, op)
    }

    fn text_of(changes: Vec<WireBoardChange>) -> String {
        changes_text(
            &WireBoardChangesResponse {
                changes,
                truncated: false,
            },
            false,
        )
    }

    #[test]
    fn each_kind_of_operation_reads_without_the_board() {
        let api = node("n-1a2b", "API server");
        let changes = vec![
            person(WireBoardChangeOp::NodeAdded {
                node: node("n-1a2b", "API"),
                note: None,
                lane: None,
            }),
            person(WireBoardChangeOp::NodeAdded {
                node: node("n-9", "Queue"),
                note: Some("jobs\nand events".into()),
                lane: None,
            }),
            person(WireBoardChangeOp::NodeSet {
                node: api.clone(),
                renamed_from: Some("API".into()),
                note: WireNoteChange::Kept,
                lane: WireLaneChange::Kept,
            }),
            person(WireBoardChangeOp::NodeSet {
                node: api.clone(),
                renamed_from: Some("API".into()),
                note: WireNoteChange::Set {
                    text: "public".into(),
                },
                lane: WireLaneChange::Kept,
            }),
            person(WireBoardChangeOp::NodeSet {
                node: api.clone(),
                renamed_from: None,
                note: WireNoteChange::Set {
                    text: "public".into(),
                },
                lane: WireLaneChange::Kept,
            }),
            person(WireBoardChangeOp::NodeSet {
                node: api.clone(),
                renamed_from: None,
                note: WireNoteChange::Cleared,
                lane: WireLaneChange::Kept,
            }),
            person(WireBoardChangeOp::NodeSet {
                node: api,
                renamed_from: None,
                note: WireNoteChange::Kept,
                lane: WireLaneChange::Kept,
            }),
            person(WireBoardChangeOp::NodeRemoved {
                node: node("n-3c4d", "Cache"),
                edges: vec![edge(
                    "e-5e6f",
                    ("n-3c4d", "Cache"),
                    ("n-db", "Database"),
                    None,
                )],
            }),
            person(WireBoardChangeOp::NodeRemoved {
                node: node("n-3c4d", "Cache"),
                edges: vec![
                    edge("e-1", ("n-1a2b", "API"), ("n-3c4d", "Cache"), Some("reads")),
                    edge("e-2", ("n-3c4d", "Cache"), ("n-3c4d", "Cache"), None),
                ],
            }),
            person(WireBoardChangeOp::NodeRemoved {
                node: node("n-x", "Lonely"),
                edges: vec![],
            }),
            person(WireBoardChangeOp::EdgeAdded {
                edge: edge(
                    "e-7a8b",
                    ("n-1a2b", "API"),
                    ("n-9", "Queue"),
                    Some("enqueues"),
                ),
            }),
            person(WireBoardChangeOp::EdgeAdded {
                edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), None),
            }),
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-7a8b", ("n-1a2b", "API"), ("n-9", "Queue"), Some("puts")),
                old_label: Some("enqueues".into()),
                old_from: None,
                old_to: None,
            }),
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), Some("polls")),
                old_label: None,
                old_from: None,
                old_to: None,
            }),
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-7a8b", ("n-1a2b", "API"), ("n-9", "Queue"), None),
                old_label: Some("puts".into()),
                old_from: None,
                old_to: None,
            }),
            person(WireBoardChangeOp::EdgeRemoved {
                edge: edge("e-7a8c", ("n-1a2b", "API"), ("n-9", "Queue"), Some("polls")),
            }),
            person(WireBoardChangeOp::BoardSet {
                title: "Checkout".into(),
                renamed_from: Some("Sample".into()),
            }),
            person(WireBoardChangeOp::BoardSet {
                title: "Checkout".into(),
                renamed_from: None,
            }),
        ];
        assert_eq!(
            text_of(changes),
            "person  added node n-1a2b \"API\"\n\
             person  added node n-9 \"Queue\" with note \"jobs\\nand events\"\n\
             person  renamed node n-1a2b \"API\" -> \"API server\"\n\
             person  renamed node n-1a2b \"API\" -> \"API server\" and set its note to \"public\"\n\
             person  set the note of node n-1a2b \"API server\" to \"public\"\n\
             person  cleared the note of node n-1a2b \"API server\"\n\
             person  set node n-1a2b \"API server\" without changing it\n\
             person  removed node n-3c4d \"Cache\" (and edge e-5e6f to \"Database\")\n\
             person  removed node n-3c4d \"Cache\" (and edges e-1 from \"API\", e-2 to itself)\n\
             person  removed node n-x \"Lonely\"\n\
             person  added edge e-7a8b \"API\" -> \"Queue\" \"enqueues\"\n\
             person  added edge e-7a8c \"API\" -> \"Queue\"\n\
             person  labeled edge e-7a8b \"API\" -> \"Queue\" \"puts\" (was \"enqueues\")\n\
             person  labeled edge e-7a8c \"API\" -> \"Queue\" \"polls\"\n\
             person  cleared the label of edge e-7a8b \"API\" -> \"Queue\" (was \"puts\")\n\
             person  removed edge e-7a8c \"API\" -> \"Queue\" \"polls\"\n\
             person  retitled the board \"Sample\" -> \"Checkout\"\n\
             person  set the board's title \"Checkout\" without changing it\n"
        );
    }

    #[test]
    fn each_lane_operation_reads_without_the_board() {
        let lane = |id: &str, label: &str| WireLaneMention {
            id: id.into(),
            label: label.into(),
        };
        let set = |renamed_from: Option<&str>, moved| {
            person(WireBoardChangeOp::LaneSet {
                lane: lane("l-1", "Shop"),
                renamed_from: renamed_from.map(Into::into),
                moved,
            })
        };
        let before_depot = || WireLaneMove::Before {
            lane: lane("l-2", "Depot"),
        };
        let removed = |nodes| {
            person(WireBoardChangeOp::LaneRemoved {
                lane: lane("l-1", "Shop"),
                nodes,
            })
        };
        let changes = vec![
            person(WireBoardChangeOp::LaneAdded {
                lane: lane("l-1", "Shop"),
                before: None,
            }),
            person(WireBoardChangeOp::LaneAdded {
                lane: lane("l-1", "Shop"),
                before: Some(lane("l-2", "Depot")),
            }),
            set(Some("Store"), WireLaneMove::Kept),
            set(None, before_depot()),
            set(None, WireLaneMove::ToRightEnd),
            set(Some("Store"), before_depot()),
            set(None, WireLaneMove::Kept),
            removed(vec![]),
            removed(vec![node("n-1", "Pack")]),
            removed(vec![node("n-1", "Pack"), node("n-2", "Ship")]),
        ];
        assert_eq!(
            text_of(changes),
            "person  added lane l-1 \"Shop\"\n\
             person  added lane l-1 \"Shop\" before lane \"Depot\"\n\
             person  renamed lane l-1 \"Store\" -> \"Shop\"\n\
             person  moved lane l-1 \"Shop\" before lane \"Depot\"\n\
             person  moved lane l-1 \"Shop\" to the right end\n\
             person  renamed lane l-1 \"Store\" -> \"Shop\" and moved it before lane \"Depot\"\n\
             person  set lane l-1 \"Shop\" without changing it\n\
             person  removed lane l-1 \"Shop\"\n\
             person  removed lane l-1 \"Shop\" (leaving node n-1 \"Pack\" in no lane)\n\
             person  removed lane l-1 \"Shop\" (leaving nodes n-1 \"Pack\", n-2 \"Ship\" in no lane)\n"
        );
    }

    #[test]
    fn a_nodes_change_of_lane_reads_as_one_line_with_its_other_changes() {
        let lane = |label: &str| {
            Some(WireLaneMention {
                id: "l-1".into(),
                label: label.into(),
            })
        };
        let set = |renamed_from: Option<&str>, note, from, to| {
            person(WireBoardChangeOp::NodeSet {
                node: node("n-1a2b", "Pack"),
                renamed_from: renamed_from.map(Into::into),
                note,
                lane: WireLaneChange::Moved { from, to },
            })
        };
        let changes = vec![
            person(WireBoardChangeOp::NodeAdded {
                node: node("n-1a2b", "Pack"),
                note: Some("boxes".into()),
                lane: lane("Shop"),
            }),
            set(None, WireNoteChange::Kept, lane("Shop"), lane("Warehouse")),
            set(None, WireNoteChange::Kept, None, lane("Shop")),
            set(None, WireNoteChange::Kept, lane("Shop"), None),
            set(None, WireNoteChange::Cleared, lane("Shop"), None),
            set(Some("Wrap"), WireNoteChange::Kept, None, lane("Shop")),
            set(
                Some("Wrap"),
                WireNoteChange::Set {
                    text: "boxes".into(),
                },
                lane("Shop"),
                lane("Warehouse"),
            ),
        ];
        assert_eq!(
            text_of(changes),
            "person  added node n-1a2b \"Pack\" in lane \"Shop\" with note \"boxes\"\n\
             person  moved node n-1a2b \"Pack\" from lane \"Shop\" to lane \"Warehouse\"\n\
             person  moved node n-1a2b \"Pack\" to lane \"Shop\"\n\
             person  moved node n-1a2b \"Pack\" out of lane \"Shop\"\n\
             person  moved node n-1a2b \"Pack\" out of lane \"Shop\" and cleared its note\n\
             person  renamed node n-1a2b \"Wrap\" -> \"Pack\" and moved it to lane \"Shop\"\n\
             person  renamed node n-1a2b \"Wrap\" -> \"Pack\", moved it from lane \"Shop\" to lane \"Warehouse\" and set its note to \"boxes\"\n"
        );
    }

    #[test]
    fn a_moved_edge_reads_with_its_old_and_new_ends() {
        let changes = vec![
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-1", ("n-1", "API"), ("n-3", "Cache"), Some("reads")),
                old_label: Some("reads".into()),
                old_from: None,
                old_to: Some(node("n-2", "Database")),
            }),
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-1", ("n-3", "Cache"), ("n-1", "API"), None),
                old_label: Some("reads".into()),
                old_from: Some(node("n-1", "API")),
                old_to: Some(node("n-3", "Cache")),
            }),
            person(WireBoardChangeOp::EdgeSet {
                edge: edge("e-1", ("n-3", "Cache"), ("n-1", "API"), None),
                old_label: None,
                old_from: None,
                old_to: None,
            }),
        ];
        assert_eq!(
            text_of(changes),
            "person  moved edge e-1 \"API\" -> \"Cache\" \"reads\" (was \"API\" -> \"Database\" \"reads\")\n\
             person  moved edge e-1 \"Cache\" -> \"API\" (was \"API\" -> \"Cache\" \"reads\")\n\
             person  set edge e-1 \"Cache\" -> \"API\" without changing it\n"
        );
    }

    #[test]
    fn the_agents_own_changes_are_marked_as_its_own() {
        let changes = vec![
            by(
                WireBoardChangeAuthor::Agent,
                WireBoardChangeOp::NodeAdded {
                    node: node("n-1", "Mine"),
                    note: None,
                    lane: None,
                },
            ),
            person(WireBoardChangeOp::NodeAdded {
                node: node("n-2", "Theirs"),
                note: None,
                lane: None,
            }),
        ];
        assert_eq!(
            changes_text(
                &WireBoardChangesResponse {
                    changes,
                    truncated: true,
                },
                true,
            ),
            "older changes were left out; these are the newest\n\
             agent   added node n-1 \"Mine\"\n\
             person  added node n-2 \"Theirs\"\n"
        );
    }

    #[test]
    fn nothing_new_is_said_in_one_line() {
        let none = WireBoardChangesResponse {
            changes: vec![],
            truncated: false,
        };
        assert_eq!(
            changes_text(&none, false),
            "no changes by the user since you last looked\n"
        );
        assert_eq!(
            changes_text(&none, true),
            "no changes since you last looked\n"
        );
    }
}
