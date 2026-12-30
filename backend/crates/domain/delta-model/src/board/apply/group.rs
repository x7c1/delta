//! Applying the operations on a board's groups, for [`Board::apply`].

use std::collections::HashMap;

use super::mint_id;
use crate::board::validate::{check_id, check_line};
use crate::board::{
    Applied, Board, BoardError, Group, GroupChange, GroupId, GroupMention, IdKind, IdMint,
    LaneMention, NodeMention, OpDescription, TextField,
};

impl Board {
    /// Carries out [`BoardOp::AddGroup`](crate::board::BoardOp::AddGroup).
    pub(super) fn add_group(
        &mut self,
        id: Option<&GroupId>,
        label: &str,
        before: Option<&GroupId>,
        outer: Option<&GroupId>,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let id = match id {
            Some(id) => {
                check_id(id.as_str(), IdKind::Group)?;
                if self.group(id).is_some() {
                    return Err(BoardError::DuplicateGroup { id: id.clone() });
                }
                id.clone()
            }
            None => GroupId(mint_id(IdKind::Group, mint, |id| {
                self.groups.iter().any(|group| group.id.as_str() == id)
            })?),
        };
        check_line(label, || TextField::GroupLabel(id.clone()))?;
        let outer_mention = self.mention_group_of(outer)?;
        let group = Group {
            id: id.clone(),
            label: label.to_owned(),
            group: outer.cloned(),
        };
        let index = match before {
            Some(before) => self.sibling_group_index(&group, before)?,
            None => self.groups.len(),
        };
        let description = OpDescription::GroupAdded {
            group: GroupMention::of(&group),
            outer: outer_mention,
        };
        self.groups.insert(index, group);
        Ok((Applied::GroupAdded { id }, description))
    }

    /// Carries out [`BoardOp::SetGroup`](crate::board::BoardOp::SetGroup).
    pub(super) fn set_group(
        &mut self,
        id: &GroupId,
        label: Option<&str>,
        outer: Option<Option<&GroupId>>,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self.group_index(id)?;
        let mut renamed_from = None;
        if let Some(label) = label {
            check_line(label, || TextField::GroupLabel(id.clone()))?;
            let group = &mut self.groups[index];
            if group.label != label {
                renamed_from = Some(std::mem::replace(&mut group.label, label.to_owned()));
            }
        }
        let outer = match outer {
            Some(outer) => self.move_group(index, outer)?,
            None => GroupChange::Kept,
        };
        let description = OpDescription::GroupSet {
            group: GroupMention::of(&self.groups[index]),
            renamed_from,
            outer,
        };
        Ok((Applied::GroupSet { id: id.clone() }, description))
    }

    /// Carries out [`BoardOp::RemoveGroup`](crate::board::BoardOp::RemoveGroup).
    pub(super) fn remove_group(
        &mut self,
        id: &GroupId,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let removed = self.groups.remove(self.group_index(id)?);
        let outer = removed.group.clone();
        let outer_mention = self.mention_group_of(outer.as_ref())?;
        let is_in_it = |group: &Option<GroupId>| group.as_ref() == Some(id);

        let mut nodes = Vec::new();
        for node in self.nodes.iter_mut().filter(|node| is_in_it(&node.group)) {
            node.group = outer.clone();
            nodes.push(NodeMention::of(&node.id, Some(node)));
        }
        // To the right end of the lanes around them, in the order they had.
        let (mut left, kept) = std::mem::take(&mut self.lanes)
            .into_iter()
            .partition::<Vec<_>, _>(|lane| is_in_it(&lane.group));
        for lane in &mut left {
            lane.group = outer.clone();
        }
        let lanes: Vec<LaneMention> = left.iter().map(LaneMention::of).collect();
        self.lanes = kept;
        self.lanes.extend(left);
        let mut groups = Vec::new();
        for group in self
            .groups
            .iter_mut()
            .filter(|group| is_in_it(&group.group))
        {
            group.group = outer.clone();
            groups.push(GroupMention::of(group));
        }

        let applied = Applied::GroupRemoved {
            id: id.clone(),
            nodes: nodes.iter().map(|node| node.id.clone()).collect(),
            lanes: lanes.iter().map(|lane| lane.id.clone()).collect(),
            groups: groups.iter().map(|group| group.id.clone()).collect(),
            group: outer,
        };
        let description = OpDescription::GroupRemoved {
            group: GroupMention::of(&removed),
            nodes,
            lanes,
            groups,
            outer: outer_mention,
        };
        Ok((applied, description))
    }

    /// The group `id` as a description names it, `None` for no group, or
    /// [`BoardError::UnknownGroup`].
    pub(super) fn mention_group_of(
        &self,
        id: Option<&GroupId>,
    ) -> Result<Option<GroupMention>, BoardError> {
        id.map(|id| Ok(GroupMention::of(&self.groups[self.group_index(id)?])))
            .transpose()
    }

    /// Where the group `id` is among the groups, or
    /// [`BoardError::UnknownGroup`].
    fn group_index(&self, id: &GroupId) -> Result<usize, BoardError> {
        self.groups
            .iter()
            .position(|group| &group.id == id)
            .ok_or_else(|| BoardError::UnknownGroup { id: id.clone() })
    }

    /// Where the group `before` is among the groups, or
    /// [`BoardError::GroupNotSibling`] when `group` is not its sibling.
    fn sibling_group_index(&self, group: &Group, before: &GroupId) -> Result<usize, BoardError> {
        let index = self.group_index(before)?;
        if self.groups[index].group != group.group {
            return Err(BoardError::GroupNotSibling {
                group: group.id.clone(),
                before: before.clone(),
            });
        }
        Ok(index)
    }

    /// Puts the group at `index` in `outer`, or in none when `None`. Fails
    /// with [`BoardError::GroupCycle`] when `outer` is that group or inside
    /// it.
    fn move_group(
        &mut self,
        index: usize,
        outer: Option<&GroupId>,
    ) -> Result<GroupChange, BoardError> {
        let to = self.mention_group_of(outer)?;
        let from = self.mention_group_of(self.groups[index].group.as_ref())?;
        let id = &self.groups[index].id;
        let around: HashMap<&GroupId, Option<&GroupId>> = self
            .groups
            .iter()
            .map(|group| (&group.id, group.group.as_ref()))
            .collect();
        // Ends, since the board has no cycle until this group is moved.
        let mut next = outer;
        while let Some(group) = next {
            if group == id {
                return Err(BoardError::GroupCycle { id: id.clone() });
            }
            next = around.get(group).copied().flatten();
        }
        self.groups[index].group = outer.cloned();
        Ok(GroupChange::between(from, to))
    }
}
