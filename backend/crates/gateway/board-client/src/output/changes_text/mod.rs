use delta_wire::board_api::{
    WireBoardChange, WireBoardChangeOp, WireBoardChangesResponse, WireEdgeMention, WireNodeMention,
};
use delta_wire::WireBoardChangeAuthor;

mod mention_text;
use mention_text::edge_ends_text;
pub(super) use mention_text::{edge_text, group_text, lane_text, node_text};

mod set_text;
use set_text::{group_set_text, lane_set_text, node_set_text};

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
        WireBoardChangeOp::GroupAdded { group, outer } => {
            let mut line = format!("added group {}", group_text(group));
            if let Some(outer) = outer {
                line.push_str(&format!(" in group {:?}", outer.label));
            }
            line
        }
        WireBoardChangeOp::GroupSet {
            group,
            renamed_from,
            outer,
        } => group_set_text(group, renamed_from.as_deref(), outer),
        WireBoardChangeOp::GroupRemoved {
            group,
            nodes,
            lanes,
            groups,
            outer,
        } => {
            let left = [
                counted("node", nodes.iter().map(node_text).collect()),
                counted("lane", lanes.iter().map(lane_text).collect()),
                counted("group", groups.iter().map(group_text).collect()),
            ];
            let left: Vec<String> = left.into_iter().flatten().collect();
            let place = match outer {
                Some(outer) => format!("group {:?}", outer.label),
                None => "no group".to_owned(),
            };
            format!(
                "removed group {}{}",
                group_text(group),
                left_in(left, &place)
            )
        }
        WireBoardChangeOp::LaneAdded {
            lane,
            before,
            group,
        } => {
            let mut line = format!("added lane {}", lane_text(lane));
            if let Some(group) = group {
                line.push_str(&format!(" in group {:?}", group.label));
            }
            if let Some(before) = before {
                line.push_str(&format!(" before lane {:?}", before.label));
            }
            line
        }
        WireBoardChangeOp::LaneSet {
            lane,
            renamed_from,
            moved,
            group,
        } => lane_set_text(lane, renamed_from.as_deref(), moved, group),
        WireBoardChangeOp::LaneRemoved { lane, nodes, group } => {
            let left = counted("node", nodes.iter().map(node_text).collect());
            let place = match group {
                Some(group) => format!("group {:?}", group.label),
                None => "no lane".to_owned(),
            };
            format!(
                "removed lane {}{}",
                lane_text(lane),
                left_in(left.into_iter().collect(), &place)
            )
        }
        WireBoardChangeOp::NodeAdded {
            node,
            note,
            lane,
            group,
        } => {
            let mut line = format!("added node {}", node_text(node));
            if let Some(lane) = lane {
                line.push_str(&format!(" in lane {:?}", lane.label));
            }
            if let Some(group) = group {
                line.push_str(&format!(" in group {:?}", group.label));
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
            group,
        } => node_set_text(node, renamed_from.as_deref(), note, lane, group),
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

/// `<kind> <item>` or `<kind>s <item>, <item>`, or `None` for no items.
fn counted(kind: &str, items: Vec<String>) -> Option<String> {
    match items.as_slice() {
        [] => None,
        [item] => Some(format!("{kind} {item}")),
        _ => Some(format!("{kind}s {}", items.join(", "))),
    }
}

/// ` (leaving <left> in <place>)` for what a removal left on the board, or
/// nothing when it left nothing.
fn left_in(left: Vec<String>, place: &str) -> String {
    if left.is_empty() {
        String::new()
    } else {
        format!(" (leaving {} in {place})", in_a_row(&left))
    }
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

/// `a`, `a and b` or `a, b and c`.
fn in_a_row(parts: &[String]) -> String {
    match parts.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => parts.concat(),
    }
}

#[cfg(test)]
mod tests;
