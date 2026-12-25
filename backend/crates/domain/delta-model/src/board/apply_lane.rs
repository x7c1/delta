//! Applying the operations on a board's lanes, for [`Board::apply`].

use super::apply::mint_id;
use super::validate::{check_id, check_line};
use super::{
    Applied, Board, BoardError, IdKind, IdMint, Lane, LaneChange, LaneId, LaneMention, LaneMove,
    NodeMention, OpDescription, TextField,
};

impl Board {
    /// Carries out [`BoardOp::AddLane`](super::BoardOp::AddLane).
    pub(super) fn add_lane(
        &mut self,
        id: Option<&LaneId>,
        label: &str,
        before: Option<&LaneId>,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let id = match id {
            Some(id) => {
                check_id(id.as_str(), IdKind::Lane)?;
                if self.lane(id).is_some() {
                    return Err(BoardError::DuplicateLane { id: id.clone() });
                }
                id.clone()
            }
            None => LaneId(mint_id(IdKind::Lane, mint, |id| {
                self.lanes.iter().any(|lane| lane.id.as_str() == id)
            })?),
        };
        check_line(label, || TextField::LaneLabel(id.clone()))?;
        let index = match before {
            Some(before) => self.lane_index(before)?,
            None => self.lanes.len(),
        };
        let description = OpDescription::LaneAdded {
            lane: LaneMention {
                id: id.clone(),
                label: label.to_owned(),
            },
            before: before.map(|before| self.mention_lane(before)).transpose()?,
        };
        self.lanes.insert(
            index,
            Lane {
                id: id.clone(),
                label: label.to_owned(),
            },
        );
        Ok((Applied::LaneAdded { id }, description))
    }

    /// Carries out [`BoardOp::SetLane`](super::BoardOp::SetLane).
    pub(super) fn set_lane(
        &mut self,
        id: &LaneId,
        label: Option<&str>,
        before: Option<Option<&LaneId>>,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self.lane_index(id)?;
        let mut renamed_from = None;
        if let Some(label) = label {
            check_line(label, || TextField::LaneLabel(id.clone()))?;
            let lane = &mut self.lanes[index];
            if lane.label != label {
                renamed_from = Some(std::mem::replace(&mut lane.label, label.to_owned()));
            }
        }
        let moved = match before {
            Some(before) => self.move_lane(index, before)?,
            None => LaneMove::Kept,
        };
        let description = OpDescription::LaneSet {
            lane: self.mention_lane(id)?,
            renamed_from,
            moved,
        };
        Ok((Applied::LaneSet { id: id.clone() }, description))
    }

    /// Carries out [`BoardOp::RemoveLane`](super::BoardOp::RemoveLane).
    pub(super) fn remove_lane(
        &mut self,
        id: &LaneId,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self.lane_index(id)?;
        let lane = self.mention_lane(id)?;
        self.lanes.remove(index);
        let mut nodes = Vec::new();
        for node in &mut self.nodes {
            if node.lane.as_ref() == Some(id) {
                node.lane = None;
                nodes.push(NodeMention::of(&node.id, Some(node)));
            }
        }
        let applied = Applied::LaneRemoved {
            id: id.clone(),
            nodes: nodes.iter().map(|node| node.id.clone()).collect(),
        };
        Ok((applied, OpDescription::LaneRemoved { lane, nodes }))
    }

    /// Puts the node at `index` in `lane`, or in none when `None`.
    pub(super) fn move_node(
        &mut self,
        index: usize,
        lane: &Option<LaneId>,
    ) -> Result<LaneChange, BoardError> {
        let mention = |lane: &Option<LaneId>| {
            lane.as_ref()
                .map(|lane| self.mention_lane(lane))
                .transpose()
        };
        let to = mention(lane)?;
        let from = mention(&self.nodes[index].lane)?;
        if from == to {
            return Ok(LaneChange::Kept);
        }
        self.nodes[index].lane = lane.clone();
        Ok(LaneChange::Moved { from, to })
    }

    /// The lane `id` as a description names it, or
    /// [`BoardError::UnknownLane`].
    pub(super) fn mention_lane(&self, id: &LaneId) -> Result<LaneMention, BoardError> {
        let lane = &self.lanes[self.lane_index(id)?];
        Ok(LaneMention {
            id: lane.id.clone(),
            label: lane.label.clone(),
        })
    }

    /// Where the lane `id` is among the lanes, or [`BoardError::UnknownLane`].
    fn lane_index(&self, id: &LaneId) -> Result<usize, BoardError> {
        self.lanes
            .iter()
            .position(|lane| &lane.id == id)
            .ok_or_else(|| BoardError::UnknownLane { id: id.clone() })
    }

    /// Moves the lane at `index` in front of `before`, or to the right end
    /// when `None`. A lane put before itself stays where it is.
    fn move_lane(&mut self, index: usize, before: Option<&LaneId>) -> Result<LaneMove, BoardError> {
        let target = match before {
            Some(before) => self.lane_index(before)?,
            None => self.lanes.len(),
        };
        if target == index || target == index + 1 {
            return Ok(LaneMove::Kept);
        }
        let moved = match before {
            Some(before) => LaneMove::Before(self.mention_lane(before)?),
            None => LaneMove::ToRightEnd,
        };
        let lane = self.lanes.remove(index);
        // Taking the lane out shifted everything to its right by one.
        let target = if target > index { target - 1 } else { target };
        self.lanes.insert(target, lane);
        Ok(moved)
    }
}
