//! Applying operations to a board as an atomic batch.

use super::validate::{check_id, check_line};
use super::{
    Applied, Board, BoardError, BoardOp, Edge, EdgeId, IdKind, IdMint, Node, NodeId, TextField,
};

/// How many tokens [`Board::apply`] asks an [`IdMint`] for before it gives up
/// on minting one id.
const MAX_MINT_ATTEMPTS: usize = 16;

impl Board {
    /// Applies a batch of operations atomically.
    ///
    /// Either every operation succeeds and the new board is returned with
    /// one [`Applied`] per operation, or `self` is left as it was and the
    /// error is a [`BoardError::InOperation`] naming the index of the failing
    /// operation and why it failed.
    ///
    /// A later operation may refer to a node an earlier one in the same batch
    /// added: that is how an agent draws a draft in one call. Since a minted
    /// id is not known until the batch has run, such a node has to be added
    /// with an explicit `id` in [`BoardOp::AddNode`], which the later
    /// operations then name.
    ///
    /// Applied to a valid board, the result is valid.
    pub fn apply(
        &self,
        ops: &[BoardOp],
        mint: &mut impl IdMint,
    ) -> Result<(Board, Vec<Applied>), BoardError> {
        let mut board = self.clone();
        let mut applied = Vec::with_capacity(ops.len());
        for (index, op) in ops.iter().enumerate() {
            let done = board
                .apply_one(op, mint)
                .map_err(|cause| BoardError::InOperation {
                    index,
                    cause: Box::new(cause),
                })?;
            applied.push(done);
        }
        Ok((board, applied))
    }

    fn apply_one(&mut self, op: &BoardOp, mint: &mut impl IdMint) -> Result<Applied, BoardError> {
        match op {
            BoardOp::AddNode { id, label, note } => {
                let id = match id {
                    Some(id) => {
                        check_id(id.as_str(), IdKind::Node)?;
                        if self.node(id).is_some() {
                            return Err(BoardError::DuplicateNode { id: id.clone() });
                        }
                        id.clone()
                    }
                    None => NodeId(mint_id(IdKind::Node, mint, |id| {
                        self.nodes.iter().any(|node| node.id.as_str() == id)
                    })?),
                };
                check_line(label, || TextField::NodeLabel(id.clone()))?;
                self.nodes.push(Node {
                    id: id.clone(),
                    label: label.clone(),
                    note: note.clone(),
                });
                Ok(Applied::NodeAdded { id })
            }
            BoardOp::SetNode { id, label, note } => {
                let node = self
                    .nodes
                    .iter_mut()
                    .find(|node| &node.id == id)
                    .ok_or_else(|| BoardError::UnknownNode { id: id.clone() })?;
                if let Some(label) = label {
                    check_line(label, || TextField::NodeLabel(id.clone()))?;
                    node.label = label.clone();
                }
                if let Some(note) = note {
                    node.note = note.clone();
                }
                Ok(Applied::NodeSet { id: id.clone() })
            }
            BoardOp::RemoveNode { id } => {
                let index = self
                    .nodes
                    .iter()
                    .position(|node| &node.id == id)
                    .ok_or_else(|| BoardError::UnknownNode { id: id.clone() })?;
                self.nodes.remove(index);
                let (removed, kept) = std::mem::take(&mut self.edges)
                    .into_iter()
                    .partition::<Vec<_>, _>(|edge| &edge.from == id || &edge.to == id);
                self.edges = kept;
                Ok(Applied::NodeRemoved {
                    id: id.clone(),
                    edges: removed.into_iter().map(|edge| edge.id).collect(),
                })
            }
            BoardOp::AddEdge { from, to, label } => {
                for end in [from, to] {
                    if self.node(end).is_none() {
                        return Err(BoardError::UnknownNode { id: end.clone() });
                    }
                }
                let id = EdgeId(mint_id(IdKind::Edge, mint, |id| {
                    self.edges.iter().any(|edge| edge.id.as_str() == id)
                })?);
                if let Some(label) = label {
                    check_line(label, || TextField::EdgeLabel(id.clone()))?;
                }
                self.edges.push(Edge {
                    id: id.clone(),
                    from: from.clone(),
                    to: to.clone(),
                    label: label.clone(),
                });
                Ok(Applied::EdgeAdded { id })
            }
            BoardOp::SetEdge { id, label } => {
                let edge = self
                    .edges
                    .iter_mut()
                    .find(|edge| &edge.id == id)
                    .ok_or_else(|| BoardError::UnknownEdge { id: id.clone() })?;
                if let Some(label) = label {
                    check_line(label, || TextField::EdgeLabel(id.clone()))?;
                }
                edge.label = label.clone();
                Ok(Applied::EdgeSet { id: id.clone() })
            }
            BoardOp::RemoveEdge { id } => {
                let index = self
                    .edges
                    .iter()
                    .position(|edge| &edge.id == id)
                    .ok_or_else(|| BoardError::UnknownEdge { id: id.clone() })?;
                self.edges.remove(index);
                Ok(Applied::EdgeRemoved { id: id.clone() })
            }
        }
    }
}

/// Mints an id of `kind` (`n-<token>` or `e-<token>`) that `taken` reports
/// free, asking `mint` again on a collision.
fn mint_id(
    kind: IdKind,
    mint: &mut impl IdMint,
    taken: impl Fn(&str) -> bool,
) -> Result<String, BoardError> {
    let prefix = match kind {
        IdKind::Node => "n",
        IdKind::Edge => "e",
        IdKind::Board => "b",
    };
    for _ in 0..MAX_MINT_ATTEMPTS {
        let id = format!("{prefix}-{}", mint.fresh_token());
        check_id(&id, kind)?;
        if !taken(&id) {
            return Ok(id);
        }
    }
    Err(BoardError::MintExhausted {
        kind,
        attempts: MAX_MINT_ATTEMPTS,
    })
}
