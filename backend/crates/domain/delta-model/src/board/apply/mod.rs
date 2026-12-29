//! Applying operations to a board as an atomic batch.

use super::validate::{check_id, check_line};
use super::{Applied, Board, BoardError, BoardOp, IdKind, IdMint, OpDescription, TextField};

mod edge;
mod group;
mod lane;
mod node;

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
    /// A later operation may refer to a group, lane or node an earlier one in the
    /// same batch added: that is how an agent draws a draft in one call. Since
    /// a minted id is not known until the batch has run, such a group, lane
    /// or node has to be added with an explicit `id`, which the later operations then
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

    fn apply_one(
        &mut self,
        op: &BoardOp,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
        match op {
            BoardOp::AddGroup {
                id,
                label,
                before,
                group,
            } => self.add_group(id.as_ref(), label, before.as_ref(), group.as_ref(), mint),
            BoardOp::SetGroup { id, label, group } => self.set_group(
                id,
                label.as_deref(),
                group.as_ref().map(|group| group.as_ref()),
            ),
            BoardOp::RemoveGroup { id } => self.remove_group(id),
            BoardOp::AddLane {
                id,
                label,
                before,
                group,
            } => self.add_lane(id.as_ref(), label, before.as_ref(), group.as_ref(), mint),
            BoardOp::SetLane {
                id,
                label,
                before,
                group,
            } => self.set_lane(
                id,
                label.as_deref(),
                before.as_ref().map(|before| before.as_ref()),
                group.as_ref().map(|group| group.as_ref()),
            ),
            BoardOp::RemoveLane { id } => self.remove_lane(id),
            BoardOp::AddNode {
                id,
                label,
                note,
                lane,
                group,
            } => self.add_node(
                id.as_ref(),
                label,
                note.as_deref(),
                lane.as_ref(),
                group.as_ref(),
                mint,
            ),
            BoardOp::SetNode {
                id,
                label,
                note,
                lane,
                group,
            } => self.set_node(
                id,
                label.as_deref(),
                note.as_ref(),
                lane.as_ref(),
                group.as_ref(),
            ),
            BoardOp::RemoveNode { id } => self.remove_node(id),
            BoardOp::AddEdge {
                id,
                from,
                to,
                label,
            } => self.add_edge(id.as_ref(), from, to, label.as_deref(), mint),
            BoardOp::SetEdge {
                id,
                from,
                to,
                label,
            } => self.set_edge(id, from.as_ref(), to.as_ref(), label.as_ref()),
            BoardOp::RemoveEdge { id } => self.remove_edge(id),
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

/// Mints an id of `kind` that `taken` reports free, asking `mint` again on a
/// collision.
fn mint_id(
    kind: IdKind,
    mint: &mut impl IdMint,
    taken: impl Fn(&str) -> bool,
) -> Result<String, BoardError> {
    let prefix = match kind {
        IdKind::Group => "g",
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
