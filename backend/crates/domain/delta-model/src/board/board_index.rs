//! A board's nodes, edges and lanes looked up by id.

use std::collections::HashMap;

use super::{Board, Edge, EdgeId, EdgeMention, Lane, LaneId, Node, NodeId, NodeMention};

/// The nodes, edges and lanes of a board, by id, for resolving many ids
/// against one board without searching its vectors each time.
///
/// Where a board breaks the uniqueness rule, an id resolves to its first node,
/// edge or lane, as [`Board::node`], [`Board::edge`] and [`Board::lane`] do.
#[derive(Debug)]
pub struct BoardIndex<'a> {
    nodes: HashMap<&'a NodeId, &'a Node>,
    edges: HashMap<&'a EdgeId, &'a Edge>,
    lanes: HashMap<&'a LaneId, &'a Lane>,
}

impl<'a> BoardIndex<'a> {
    /// The index of `board`'s nodes, edges and lanes.
    pub fn new(board: &'a Board) -> BoardIndex<'a> {
        let mut nodes = HashMap::with_capacity(board.nodes.len());
        for node in &board.nodes {
            nodes.entry(&node.id).or_insert(node);
        }
        let mut edges = HashMap::with_capacity(board.edges.len());
        for edge in &board.edges {
            edges.entry(&edge.id).or_insert(edge);
        }
        let mut lanes = HashMap::with_capacity(board.lanes.len());
        for lane in &board.lanes {
            lanes.entry(&lane.id).or_insert(lane);
        }
        BoardIndex {
            nodes,
            edges,
            lanes,
        }
    }

    /// The node with this id, if any.
    pub fn node(&self, id: &NodeId) -> Option<&'a Node> {
        self.nodes.get(id).copied()
    }

    /// The edge with this id, if any.
    pub fn edge(&self, id: &EdgeId) -> Option<&'a Edge> {
        self.edges.get(id).copied()
    }

    /// The lane with this id, if any.
    pub fn lane(&self, id: &LaneId) -> Option<&'a Lane> {
        self.lanes.get(id).copied()
    }

    /// The node `id` as a description names it, as [`Board::mention_node`]
    /// does: its label, or its id when the board has no such node.
    pub(crate) fn mention_node(&self, id: &NodeId) -> NodeMention {
        NodeMention::of(id, self.node(id))
    }

    /// `edge` as a description names it, as [`Board::mention_edge`] does.
    pub(crate) fn mention_edge(&self, edge: &Edge) -> EdgeMention {
        EdgeMention {
            id: edge.id.clone(),
            from: self.mention_node(&edge.from),
            to: self.mention_node(&edge.to),
            label: edge.label.clone(),
        }
    }
}
