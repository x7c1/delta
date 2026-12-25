use delta_wire::board_api::WireBoardApplied;

/// A change: one line per applied operation, naming the id it gave or
/// changed.
pub(crate) fn applied_text(applied: &[WireBoardApplied]) -> String {
    let mut text = String::new();
    for applied in applied {
        let line = match applied {
            WireBoardApplied::LaneAdded { id } => format!("added lane {id}"),
            WireBoardApplied::LaneSet { id } => format!("changed lane {id}"),
            WireBoardApplied::LaneRemoved { id, nodes } if nodes.is_empty() => {
                format!("removed lane {id}")
            }
            WireBoardApplied::LaneRemoved { id, nodes } => {
                format!(
                    "removed lane {id}, leaving in no lane: {}",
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_applied_operation_names_its_id() {
        let applied = [
            WireBoardApplied::LaneAdded { id: "l-1".into() },
            WireBoardApplied::LaneSet { id: "l-1".into() },
            WireBoardApplied::LaneRemoved {
                id: "l-1".into(),
                nodes: vec!["a".into(), "b".into()],
            },
            WireBoardApplied::LaneRemoved {
                id: "l-2".into(),
                nodes: vec![],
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
            "added lane l-1\n\
             changed lane l-1\n\
             removed lane l-1, leaving in no lane: a, b\n\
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
