//! Applying the operations on a board's nodes, for [`Board::apply`].

use super::mint_id;
use crate::board::validate::{check_id, check_line};
use crate::board::{
    Applied, Board, BoardError, GroupChange, GroupId, IdKind, IdMint, LaneChange, LaneId, Node,
    NodeId, NodeMention, NoteChange, OpDescription, TextField,
};

impl Board {
    /// Carries out [`BoardOp::AddNode`](crate::board::BoardOp::AddNode).
    pub(super) fn add_node(
        &mut self,
        id: Option<&NodeId>,
        label: &str,
        note: Option<&str>,
        lane: Option<&LaneId>,
        group: Option<&GroupId>,
        mint: &mut impl IdMint,
    ) -> Result<(Applied, OpDescription), BoardError> {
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
        if lane.is_some() && group.is_some() {
            return Err(BoardError::TwoContainers { node: id });
        }
        let lane_mention = self.mention_lane_of(lane)?;
        let group_mention = self.mention_group_of(group)?;
        self.nodes.push(Node {
            id: id.clone(),
            label: label.to_owned(),
            note: note.map(str::to_owned),
            lane: lane.cloned(),
            group: group.cloned(),
        });
        let description = OpDescription::NodeAdded {
            node: NodeMention {
                id: id.clone(),
                label: label.to_owned(),
            },
            note: note.map(str::to_owned),
            lane: lane_mention,
            group: group_mention,
        };
        Ok((Applied::NodeAdded { id }, description))
    }

    /// Carries out [`BoardOp::SetNode`](crate::board::BoardOp::SetNode).
    pub(super) fn set_node(
        &mut self,
        id: &NodeId,
        label: Option<&str>,
        note: Option<&Option<String>>,
        lane: Option<&Option<LaneId>>,
        group: Option<&Option<GroupId>>,
    ) -> Result<(Applied, OpDescription), BoardError> {
        let index = self
            .nodes
            .iter()
            .position(|node| &node.id == id)
            .ok_or_else(|| BoardError::UnknownNode { id: id.clone() })?;
        if let Some(label) = label {
            check_line(label, || TextField::NodeLabel(id.clone()))?;
        }
        let (lane, group) = self.move_node(index, lane, group)?;
        let node = &mut self.nodes[index];
        let renamed_from = match label {
            Some(label) if node.label != label => {
                Some(std::mem::replace(&mut node.label, label.to_owned()))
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
            group,
        };
        Ok((Applied::NodeSet { id: id.clone() }, description))
    }

    /// Carries out [`BoardOp::RemoveNode`](crate::board::BoardOp::RemoveNode).
    pub(super) fn remove_node(
        &mut self,
        id: &NodeId,
    ) -> Result<(Applied, OpDescription), BoardError> {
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

    /// The node `id` as a description names it. Only called with the id of
    /// an existing node; an unknown one is named by its id alone.
    pub(crate) fn mention_node(&self, id: &NodeId) -> NodeMention {
        NodeMention::of(id, self.node(id))
    }

    /// Changes the lane and/or the group of the node at `index`, as
    /// [`Board::set_node`] takes them.
    fn move_node(
        &mut self,
        index: usize,
        lane: Option<&Option<LaneId>>,
        group: Option<&Option<GroupId>>,
    ) -> Result<(LaneChange, GroupChange), BoardError> {
        let node = &self.nodes[index];
        let (to_lane, to_group) = match (lane, group) {
            (Some(Some(_)), Some(Some(_))) => {
                return Err(BoardError::TwoContainers {
                    node: node.id.clone(),
                })
            }
            // Going into one container leaves the other.
            (Some(Some(lane)), _) => (Some(lane.clone()), None),
            (_, Some(Some(group))) => (None, Some(group.clone())),
            // Whatever is given here is `null`, which clears its own field.
            (lane, group) => (
                node.lane.clone().filter(|_| lane.is_none()),
                node.group.clone().filter(|_| group.is_none()),
            ),
        };
        let from = self.mention_lane_of(node.lane.as_ref())?;
        let to = self.mention_lane_of(to_lane.as_ref())?;
        let lane_change = if from == to {
            LaneChange::Kept
        } else {
            LaneChange::Moved { from, to }
        };
        let group_change = GroupChange::between(
            self.mention_group_of(node.group.as_ref())?,
            self.mention_group_of(to_group.as_ref())?,
        );
        let node = &mut self.nodes[index];
        node.lane = to_lane;
        node.group = to_group;
        Ok((lane_change, group_change))
    }
}
