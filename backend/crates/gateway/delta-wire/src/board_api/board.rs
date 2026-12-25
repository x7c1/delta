//! A board as the board API returns it.

use delta_model::Board;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireBoardEdge, WireBoardLane, WireBoardNode};

/// A board: its id, its title, its lanes from left to right, and its nodes and
/// edges in board order.
///
/// Wire twin of the domain [`Board`], field for field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "Board")]
pub struct WireBoard {
    pub id: String,
    pub title: String,
    pub lanes: Vec<WireBoardLane>,
    pub nodes: Vec<WireBoardNode>,
    pub edges: Vec<WireBoardEdge>,
}

impl From<&Board> for WireBoard {
    fn from(board: &Board) -> Self {
        WireBoard {
            id: board.id.as_str().to_owned(),
            title: board.title.clone(),
            lanes: board.lanes.iter().map(WireBoardLane::from).collect(),
            nodes: board.nodes.iter().map(WireBoardNode::from).collect(),
            edges: board.edges.iter().map(WireBoardEdge::from).collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use delta_model::{Edge, Lane, Node};

    #[test]
    fn a_board_serializes_with_its_lanes_nodes_and_edges_in_order() {
        let board = Board {
            id: "b-1".into(),
            title: "Orders".to_owned(),
            lanes: vec![Lane {
                id: "shop".into(),
                label: "Shop".to_owned(),
            }],
            nodes: vec![
                Node {
                    id: "customer".into(),
                    label: "Customer".to_owned(),
                    note: Some("buys books".to_owned()),
                    lane: Some("shop".into()),
                },
                Node {
                    id: "order".into(),
                    label: "Order".to_owned(),
                    note: None,
                    lane: None,
                },
            ],
            edges: vec![Edge {
                id: "e-1".into(),
                from: "customer".into(),
                to: "order".into(),
                label: None,
            }],
        };
        assert_eq!(
            serde_json::to_value(WireBoard::from(&board)).unwrap(),
            serde_json::json!({
                "id": "b-1",
                "title": "Orders",
                "lanes": [{ "id": "shop", "label": "Shop" }],
                "nodes": [
                    { "id": "customer", "label": "Customer", "note": "buys books", "lane": "shop" },
                    { "id": "order", "label": "Order", "note": null, "lane": null },
                ],
                "edges": [
                    { "id": "e-1", "from": "customer", "to": "order", "label": null },
                ],
            }),
        );
    }
}
