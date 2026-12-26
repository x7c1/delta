use delta_wire::board_api::WireBoardApplied;

/// A change: one line per applied operation, naming the id it gave or
/// changed.
pub(crate) fn applied_text(applied: &[WireBoardApplied]) -> String {
    let mut text = String::new();
    for applied in applied {
        let line = match applied {
            WireBoardApplied::GroupAdded { id } => format!("added group {id}"),
            WireBoardApplied::GroupSet { id } => format!("changed group {id}"),
            WireBoardApplied::GroupRemoved {
                id,
                nodes,
                lanes,
                groups,
                group,
            } => {
                let left: Vec<String> = [("nodes", nodes), ("lanes", lanes), ("groups", groups)]
                    .into_iter()
                    .filter(|(_, ids)| !ids.is_empty())
                    .map(|(kind, ids)| format!("{kind} {}", ids.join(", ")))
                    .collect();
                if left.is_empty() {
                    format!("removed group {id}")
                } else {
                    let place = place_text(group.as_deref(), "no group");
                    format!(
                        "removed group {id}, leaving in {place}: {}",
                        left.join("; ")
                    )
                }
            }
            WireBoardApplied::LaneAdded { id } => format!("added lane {id}"),
            WireBoardApplied::LaneSet { id } => format!("changed lane {id}"),
            WireBoardApplied::LaneRemoved { id, nodes, .. } if nodes.is_empty() => {
                format!("removed lane {id}")
            }
            WireBoardApplied::LaneRemoved { id, nodes, group } => {
                format!(
                    "removed lane {id}, leaving in {}: {}",
                    place_text(group.as_deref(), "no lane"),
                    nodes.join(", ")
                )
            }
            WireBoardApplied::NodeAdded { id } => format!("added node {id}"),
            WireBoardApplied::NodeSet { id } => format!("changed node {id}"),
            WireBoardApplied::NodeRemoved { id, edges } if edges.is_empty() => {
                format!("removed node {id}")
            }
            WireBoardApplied::NodeRemoved { id, edges } => {
                format!("removed node {id} and edges {}", edges.join(", "))
            }
            WireBoardApplied::EdgeAdded { id } => format!("added edge {id}"),
            WireBoardApplied::EdgeSet { id } => format!("changed edge {id}"),
            WireBoardApplied::EdgeRemoved { id } => format!("removed edge {id}"),
            WireBoardApplied::BoardSet { id } => format!("changed the title of board {id}"),
        };
        text.push_str(&line);
        text.push('\n');
    }
    text
}

/// Where a removal left things: `group <id>`, or `none` when in no group.
fn place_text(group: Option<&str>, none: &str) -> String {
    group.map_or_else(|| none.to_owned(), |id| format!("group {id}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_applied_operation_names_its_id() {
        let applied = [
            WireBoardApplied::GroupAdded { id: "g-1".into() },
            WireBoardApplied::GroupSet { id: "g-1".into() },
            WireBoardApplied::GroupRemoved {
                id: "g-1".into(),
                nodes: vec!["a".into(), "b".into()],
                lanes: vec![],
                groups: vec!["g-3".into()],
                group: Some("g-2".into()),
            },
            WireBoardApplied::GroupRemoved {
                id: "g-2".into(),
                nodes: vec![],
                lanes: vec!["l-1".into()],
                groups: vec![],
                group: None,
            },
            WireBoardApplied::GroupRemoved {
                id: "g-3".into(),
                nodes: vec![],
                lanes: vec![],
                groups: vec![],
                group: None,
            },
            WireBoardApplied::LaneAdded { id: "l-1".into() },
            WireBoardApplied::LaneSet { id: "l-1".into() },
            WireBoardApplied::LaneRemoved {
                id: "l-1".into(),
                nodes: vec!["a".into(), "b".into()],
                group: None,
            },
            WireBoardApplied::LaneRemoved {
                id: "l-3".into(),
                nodes: vec!["a".into()],
                group: Some("g-1".into()),
            },
            WireBoardApplied::LaneRemoved {
                id: "l-2".into(),
                nodes: vec![],
                group: None,
            },
            WireBoardApplied::NodeAdded { id: "n-1".into() },
            WireBoardApplied::NodeSet { id: "a".into() },
            WireBoardApplied::NodeRemoved {
                id: "a".into(),
                edges: vec!["e-1".into(), "e-2".into()],
            },
            WireBoardApplied::NodeRemoved {
                id: "b".into(),
                edges: vec![],
            },
            WireBoardApplied::EdgeAdded { id: "e-3".into() },
            WireBoardApplied::EdgeSet { id: "e-3".into() },
            WireBoardApplied::EdgeRemoved { id: "e-3".into() },
            WireBoardApplied::BoardSet { id: "b-1".into() },
        ];
        assert_eq!(
            applied_text(&applied),
            "added group g-1\n\
             changed group g-1\n\
             removed group g-1, leaving in group g-2: nodes a, b; groups g-3\n\
             removed group g-2, leaving in no group: lanes l-1\n\
             removed group g-3\n\
             added lane l-1\n\
             changed lane l-1\n\
             removed lane l-1, leaving in no lane: a, b\n\
             removed lane l-3, leaving in group g-1: a\n\
             removed lane l-2\n\
             added node n-1\n\
             changed node a\n\
             removed node a and edges e-1, e-2\n\
             removed node b\n\
             added edge e-3\n\
             changed edge e-3\n\
             removed edge e-3\n\
             changed the title of board b-1\n"
        );
    }
}
