//! Applying operations to a board as an atomic batch.

use super::validate::{check_id, check_line};
use super::{
    Applied, Board, BoardError, BoardOp, Edge, EdgeId, EdgeMention, IdKind, IdMint, LaneChange,
    Node, NodeId, NodeMention, NoteChange, OpDescription, TextField,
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
    /// A later operation may refer to a lane or node an earlier one in the
    /// same batch added: that is how an agent draws a draft in one call. Since
    /// a minted id is not known until the batch has run, such a lane or node
    /// has to be added with an explicit `id`, which the later operations then
    /// name.
    ///
    /// Applied to a valid board, the result is valid.
    pub fn apply(
        &self,
        ops: &[BoardOp],
        mint: &mut impl IdMint,
    ) -> Result<(Board, Vec<Applied>), BoardError> {
        let (board, applied, _) = self.apply_described(ops, mint)?;
        Ok((board, applied))
    }

    /// [`Board::apply`], also answering an [`OpDescription`] of each
    /// operation, in the order of the batch: what it did, told with the
    /// labels and notes as they stood when it ran, so that a later operation
    /// of the same batch does not blur an earlier one.
    pub fn apply_described(
        &self,
        ops: &[BoardOp],
        mint: &mut impl IdMint,
    ) -> Result<(Board, Vec<Applied>, Vec<OpDescription>), BoardError> {
        let mut board = self.clone();
        let mut applied = Vec::with_capacity(ops.len());
        let mut described = Vec::with_capacity(ops.len());
        for (index, op) in ops.iter().enumerate() {
            let (done, description) =
                board
                    .apply_one(op, mint)
                    .map_err(|cause| BoardError::InOperation {
                        index,
                        cause: Box::new(cause),
                    })?;
            applied.push(done);
            described.push(description);
        }
        Ok((board, applied, described))
    }

    /// The node `id` as a description names it. Only called with the id of
    /// an existing node; an unknown one is named by its id alone.
    pub(crate) fn mention_node(&self, id: &NodeId) -> NodeMention {
        NodeMention::of(id, self.node(id))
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

    fn apply_one(
        &mut self,
        op: &BoardOp,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
        match op {
            BoardOp::AddLane { id, label, before } => {
                self.add_lane(id.as_ref(), label, before.as_ref(), mint)
            }
            BoardOp::SetLane { id, label, before } => self.set_lane(
                id,
                label.as_deref(),
                before.as_ref().map(|before| before.as_ref()),
            ),
            BoardOp::RemoveLane { id } => self.remove_lane(id),
            BoardOp::AddNode {
                id,
                label,
                note,
                lane,
            } => {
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
                let mention = lane
                    .as_ref()
                    .map(|lane| self.mention_lane(lane))
                    .transpose()?;
                self.nodes.push(Node {
                    id: id.clone(),
                    label: label.clone(),
                    note: note.clone(),
                    lane: lane.clone(),
                });
                let description = OpDescription::NodeAdded {
                    node: NodeMention {
                        id: id.clone(),
                        label: label.clone(),
                    },
                    note: note.clone(),
                    lane: mention,
                };
                Ok((Applied::NodeAdded { id }, description))
            }
            BoardOp::SetNode {
                id,
                label,
                note,
                lane,
            } => {
                let index = self
                    .nodes
                    .iter()
                    .position(|node| &node.id == id)
                    .ok_or_else(|| BoardError::UnknownNode { id: id.clone() })?;
                if let Some(label) = label {
                    check_line(label, || TextField::NodeLabel(id.clone()))?;
                }
                let lane = match lane {
                    Some(lane) => self.move_node(index, lane)?,
                    None => LaneChange::Kept,
                };
                let node = &mut self.nodes[index];
                let renamed_from = match label {
                    Some(label) if &node.label != label => {
                        Some(std::mem::replace(&mut node.label, label.clone()))
                    }
                    _ => None,
                };
                let note = match note {
                    Some(note) if &node.note != note => {
                        node.note = note.clone();
                        match note {
                            Some(text) => NoteChange::Set(text.clone()),
                            None => NoteChange::Cleared,
                        }
                    }
                    _ => NoteChange::Kept,
                };
                let description = OpDescription::NodeSet {
                    node: NodeMention {
                        id: id.clone(),
                        label: node.label.clone(),
                    },
                    renamed_from,
                    note,
                    lane,
                };
                Ok((Applied::NodeSet { id: id.clone() }, description))
            }
            BoardOp::RemoveNode { id } => {
                let index = self
                    .nodes
                    .iter()
                    .position(|node| &node.id == id)
                    .ok_or_else(|| BoardError::UnknownNode { id: id.clone() })?;
                let (removed, kept) = std::mem::take(&mut self.edges)
                    .into_iter()
                    .partition::<Vec<_>, _>(|edge| &edge.from == id || &edge.to == id);
                // Described while the node is still there to label its edges' ends.
                let description = OpDescription::NodeRemoved {
                    node: self.mention_node(id),
                    edges: removed.iter().map(|edge| self.mention_edge(edge)).collect(),
                };
                self.nodes.remove(index);
                self.edges = kept;
                let applied = Applied::NodeRemoved {
                    id: id.clone(),
                    edges: removed.into_iter().map(|edge| edge.id).collect(),
                };
                Ok((applied, description))
            }
            BoardOp::AddEdge {
                id,
                from,
                to,
                label,
            } => {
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
                    label: label.clone(),
                };
                let description = OpDescription::EdgeAdded {
                    edge: self.mention_edge(&edge),
                };
                self.edges.push(edge);
                Ok((Applied::EdgeAdded { id }, description))
            }
            BoardOp::SetEdge {
                id,
                from,
                to,
                label,
            } => {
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
            BoardOp::RemoveEdge { id } => {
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
            BoardOp::SetBoard { title } => {
                check_line(title, || TextField::Title)?;
                let renamed_from = (&self.title != title)
                    .then(|| std::mem::replace(&mut self.title, title.clone()));
                let description = OpDescription::BoardSet {
                    title: title.clone(),
                    renamed_from,
                };
                Ok((
                    Applied::BoardSet {
                        id: self.id.clone(),
                    },
                    description,
                ))
            }
        }
    }
}

/// Moves `end` to `to` when it is given and differs, answering the node it
/// was at before.
fn moved(end: &mut NodeId, to: &Option<NodeId>) -> Option<NodeId> {
    match to {
        Some(to) if to != end => Some(std::mem::replace(end, to.clone())),
        _ => None,
    }
}

/// Mints an id of `kind` (`l-<token>`, `n-<token>` or `e-<token>`) that `taken`
/// reports free, asking `mint` again on a collision.
pub(super) fn mint_id(
    kind: IdKind,
    mint: &mut impl IdMint,
    taken: impl Fn(&str) -> bool,
) -> Result<String, BoardError> {
    let prefix = match kind {
        IdKind::Lane => "l",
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
