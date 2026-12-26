//! Applying the operations on a board's lanes, for [`Board::apply`].

use super::mint_id;
use crate::board::validate::{check_id, check_line};
use crate::board::{
    Applied, Board, BoardError, GroupChange, GroupId, IdKind, IdMint, Lane, LaneId, LaneMention,
    LaneMove, NodeMention, OpDescription, TextField,
};

impl Board {
    /// Carries out [`BoardOp::AddLane`](crate::board::BoardOp::AddLane).
    pub(super) fn add_lane(
        &mut self,
        id: Option<&LaneId>,
        label: &str,
        before: Option<&LaneId>,
        group: Option<&GroupId>,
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
        let group_mention = self.mention_group_of(group)?;
        let lane = Lane {
            id: id.clone(),
            label: label.to_owned(),
            group: group.cloned(),
        };
        let index = match before {
            Some(before) => self.sibling_index(&lane, before)?,
            None => self.lanes.len(),
        };
        let description = OpDescription::LaneAdded {
            lane: LaneMention::of(&lane),
            before: self.mention_lane_of(before)?,
            group: group_mention,
        };
        self.lanes.insert(index, lane);
        Ok((Applied::LaneAdded { id }, description))
    }

    /// Carries out [`BoardOp::SetLane`](crate::board::BoardOp::SetLane).
    pub(super) fn set_lane(
        &mut self,
        id: &LaneId,
        label: Option<&str>,
        before: Option<Option<&LaneId>>,
        group: Option<Option<&GroupId>>,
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
        let group = match group {
            Some(group) => {
                let to = self.mention_group_of(group)?;
                let from = self.mention_group_of(self.lanes[index].group.as_ref())?;
                self.lanes[index].group = group.cloned();
                GroupChange::between(from, to)
            }
            None => GroupChange::Kept,
        };
        let changed_group = group != GroupChange::Kept;
        // Naming the lane itself is the same as leaving `before` out.
        let place = match before {
            Some(Some(before)) if before == id => None,
            place => place,
        };
        let moved = match place {
            Some(Some(before)) => self.move_lane_before(index, before, changed_group)?,
            Some(None) => self.move_lane_to_right_end(index, changed_group),
            None if changed_group => self.move_lane_to_right_end(index, changed_group),
            None => LaneMove::Kept,
        };
        let description = OpDescription::LaneSet {
            lane: self.mention_lane(id)?,
            renamed_from,
            moved,
            group,
        };
        Ok((Applied::LaneSet { id: id.clone() }, description))
    }

    /// Carries out [`BoardOp::RemoveLane`](crate::board::BoardOp::RemoveLane).
    pub(super) fn remove_lane(
        &mut self,
        id: &LaneId,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let removed = self.lanes.remove(self.lane_index(id)?);
        let group = self.mention_group_of(removed.group.as_ref())?;
        let mut nodes = Vec::new();
        for node in &mut self.nodes {
            if node.lane.as_ref() == Some(id) {
                node.lane = None;
                node.group = removed.group.clone();
                nodes.push(NodeMention::of(&node.id, Some(node)));
            }
        }
        let applied = Applied::LaneRemoved {
            id: id.clone(),
            nodes: nodes.iter().map(|node| node.id.clone()).collect(),
            group: removed.group.clone(),
        };
        let description = OpDescription::LaneRemoved {
            lane: LaneMention::of(&removed),
            nodes,
            group,
        };
        Ok((applied, description))
    }

    /// The lane `id` as a description names it, `None` for no lane, or
    /// [`BoardError::UnknownLane`].
    pub(super) fn mention_lane_of(
        &self,
        id: Option<&LaneId>,
    ) -> Result<Option<LaneMention>, BoardError> {
        id.map(|id| self.mention_lane(id)).transpose()
    }

    /// The lane `id` as a description names it, or
    /// [`BoardError::UnknownLane`].
    fn mention_lane(&self, id: &LaneId) -> Result<LaneMention, BoardError> {
        Ok(LaneMention::of(&self.lanes[self.lane_index(id)?]))
    }

    /// Where the lane `id` is among the lanes, or [`BoardError::UnknownLane`].
    fn lane_index(&self, id: &LaneId) -> Result<usize, BoardError> {
        self.lanes
            .iter()
            .position(|lane| &lane.id == id)
            .ok_or_else(|| BoardError::UnknownLane { id: id.clone() })
    }

    /// Where the lane `before` is among the lanes, or
    /// [`BoardError::LaneNotSibling`] when `lane` is not its sibling.
    fn sibling_index(&self, lane: &Lane, before: &LaneId) -> Result<usize, BoardError> {
        let index = self.lane_index(before)?;
        if self.lanes[index].group != lane.group {
            return Err(BoardError::LaneNotSibling {
                lane: lane.id.clone(),
                before: before.clone(),
            });
        }
        Ok(index)
    }

    /// The sibling directly to the right of the lane at `index`, if any.
    fn next_sibling(&self, index: usize) -> Option<&Lane> {
        let group = &self.lanes[index].group;
        self.lanes[index + 1..]
            .iter()
            .find(|lane| &lane.group == group)
    }

    /// Moves the lane at `index` in front of its sibling `before`. It is
    /// [`LaneMove::Kept`] when it stands there already, unless it has just
    /// come from another group (`changed_group`).
    fn move_lane_before(
        &mut self,
        index: usize,
        before: &LaneId,
        changed_group: bool,
    ) -> Result<LaneMove, BoardError> {
        let target = self.sibling_index(&self.lanes[index], before)?;
        let next = self.next_sibling(index).map(|lane| &lane.id);
        if next == Some(before) && !changed_group {
            return Ok(LaneMove::Kept);
        }
        let moved = LaneMove::Before(LaneMention::of(&self.lanes[target]));
        let lane = self.lanes.remove(index);
        // Taking the lane out shifted everything to its right by one.
        let target = if target > index { target - 1 } else { target };
        self.lanes.insert(target, lane);
        Ok(moved)
    }

    /// Moves the lane at `index` to the right end of its siblings. It is
    /// [`LaneMove::Kept`] when it stands there already, unless it has just
    /// come from another group (`changed_group`).
    fn move_lane_to_right_end(&mut self, index: usize, changed_group: bool) -> LaneMove {
        if self.next_sibling(index).is_some() {
            let lane = self.lanes.remove(index);
            self.lanes.push(lane);
        } else if !changed_group {
            return LaneMove::Kept;
        }
        LaneMove::ToRightEnd
    }
}
