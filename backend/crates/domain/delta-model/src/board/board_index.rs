//! A board's nodes and edges looked up by id.

use std::collections::HashMap;

use super::{Board, Edge, EdgeId, EdgeMention, Node, NodeId, NodeMention};

/// The nodes and edges of a board, by id, for resolving many ids against one
/// board without searching its vectors each time.
///
/// Where a board breaks the uniqueness rule, an id resolves to its first node
/// or edge, as [`Board::node`] and [`Board::edge`] do.
#[derive(Debug)]
pub struct BoardIndex<'a> {
    nodes: HashMap<&'a NodeId, &'a Node>,
    edges: HashMap<&'a EdgeId, &'a Edge>,
}

impl<'a> BoardIndex<'a> {
    /// The index of `board`'s nodes and edges.
    pub fn new(board: &'a Board) -> BoardIndex<'a> {
        let mut nodes = HashMap::with_capacity(board.nodes.len());
        for node in &board.nodes {
            nodes.entry(&node.id).or_insert(node);
        }
        let mut edges = HashMap::with_capacity(board.edges.len());
        for edge in &board.edges {
            edges.entry(&edge.id).or_insert(edge);
        }
        BoardIndex { nodes, edges }
    }

    /// The node with this id, if any.
    pub fn node(&self, id: &NodeId) -> Option<&'a Node> {
        self.nodes.get(id).copied()
    }

    /// The edge with this id, if any.
    pub fn edge(&self, id: &EdgeId) -> Option<&'a Edge> {
        self.edges.get(id).copied()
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
