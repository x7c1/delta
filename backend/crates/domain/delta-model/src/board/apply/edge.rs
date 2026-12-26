//! Applying the operations on a board's edges, for [`Board::apply`].

use super::mint_id;
use crate::board::validate::{check_id, check_line};
use crate::board::{
    Applied, Board, BoardError, Edge, EdgeId, EdgeMention, IdKind, IdMint, NodeId, OpDescription,
    TextField,
};

impl Board {
    /// Carries out [`BoardOp::AddEdge`](crate::board::BoardOp::AddEdge).
    pub(super) fn add_edge(
        &mut self,
        id: Option<&EdgeId>,
        from: &NodeId,
        to: &NodeId,
        label: Option<&str>,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
        for end in [from, to] {
            if self.node(end).is_none() {
                return Err(BoardError::UnknownNode { id: end.clone() });
            }
        }
        let id = match id {
            Some(id) => {
                check_id(id.as_str(), IdKind::Edge)?;
                if self.edges.iter().any(|edge| &edge.id == id) {
                    return Err(BoardError::DuplicateEdge { id: id.clone() });
                }
                id.clone()
            }
            None => EdgeId(mint_id(IdKind::Edge, mint, |id| {
                self.edges.iter().any(|edge| edge.id.as_str() == id)
            })?),
        };
        if let Some(label) = label {
            check_line(label, || TextField::EdgeLabel(id.clone()))?;
        }
        let edge = Edge {
            id: id.clone(),
            from: from.clone(),
            to: to.clone(),
            label: label.map(str::to_owned),
        };
        let description = OpDescription::EdgeAdded {
            edge: self.mention_edge(&edge),
        };
        self.edges.push(edge);
        Ok((Applied::EdgeAdded { id }, description))
    }

    /// Carries out [`BoardOp::SetEdge`](crate::board::BoardOp::SetEdge).
    pub(super) fn set_edge(
        &mut self,
        id: &EdgeId,
        from: Option<&NodeId>,
        to: Option<&NodeId>,
        label: Option<&Option<String>>,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self
            .edges
            .iter()
            .position(|edge| &edge.id == id)
            .ok_or_else(|| BoardError::UnknownEdge { id: id.clone() })?;
        for end in [from, to].into_iter().flatten() {
            if self.node(end).is_none() {
                return Err(BoardError::UnknownNode { id: end.clone() });
            }
        }
        if let Some(Some(label)) = label {
            check_line(label, || TextField::EdgeLabel(id.clone()))?;
        }
        let edge = &mut self.edges[index];
        let old_label = edge.label.clone();
        if let Some(label) = label {
            edge.label = label.clone();
        }
        let old_from = moved(&mut edge.from, from);
        let old_to = moved(&mut edge.to, to);
        let edge = edge.clone();
        let description = OpDescription::EdgeSet {
            edge: self.mention_edge(&edge),
            old_label,
            old_from: old_from.map(|end| self.mention_node(&end)),
            old_to: old_to.map(|end| self.mention_node(&end)),
        };
        Ok((Applied::EdgeSet { id: id.clone() }, description))
    }

    /// Carries out [`BoardOp::RemoveEdge`](crate::board::BoardOp::RemoveEdge).
    pub(super) fn remove_edge(
        &mut self,
        id: &EdgeId,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self
            .edges
            .iter()
            .position(|edge| &edge.id == id)
            .ok_or_else(|| BoardError::UnknownEdge { id: id.clone() })?;
        let edge = self.edges.remove(index);
        let description = OpDescription::EdgeRemoved {
            edge: self.mention_edge(&edge),
        };
        Ok((Applied::EdgeRemoved { id: id.clone() }, description))
    }

    /// `edge` as a description names it, its ends labelled from this board.
    pub(crate) fn mention_edge(&self, edge: &Edge) -> EdgeMention {
        EdgeMention {
            id: edge.id.clone(),
            from: self.mention_node(&edge.from),
            to: self.mention_node(&edge.to),
            label: edge.label.clone(),
        }
    }
}

/// Moves `end` to `to` when it is given and differs, answering the node it
/// was at before.
fn moved(end: &mut NodeId, to: Option<&NodeId>) -> Option<NodeId> {
    match to {
        Some(to) if to != end => Some(std::mem::replace(end, to.clone())),
        _ => None,
    }
}
