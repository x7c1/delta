//! The rules a valid board obeys, shared by [`Board::validate`] and the
//! operations of [`Board::apply`].

use std::collections::{HashMap, HashSet};

use super::{Board, BoardError, GroupId, GroupMember, IdKind, TextField};

/// The longest an id may be, in bytes.
pub const MAX_BOARD_ID_BYTES: usize = 64;

impl Board {
    /// Checks every rule a valid board obeys (listed on [`Board`]), reporting
    /// the first one broken.
    ///
    /// A board read from outside Delta (a file a person or another tool
    /// edited) must pass this before it is used.
    pub fn validate(&self) -> Result<(), BoardError> {
        check_id(self.id.as_str(), IdKind::Board)?;
        check_line(&self.title, || TextField::Title)?;

        let mut group_ids = HashSet::with_capacity(self.groups.len());
        for group in &self.groups {
            check_id(group.id.as_str(), IdKind::Group)?;
            if !group_ids.insert(&group.id) {
                return Err(BoardError::DuplicateGroup {
                    id: group.id.clone(),
                });
            }
            check_line(&group.label, || TextField::GroupLabel(group.id.clone()))?;
        }
        let check_group = |group: &Option<GroupId>, member: &dyn Fn() -> GroupMember| match group {
            Some(group) if !group_ids.contains(group) => Err(BoardError::DanglingGroup {
                member: member(),
                group: group.clone(),
            }),
            _ => Ok(()),
        };
        for group in &self.groups {
            check_group(&group.group, &|| GroupMember::Group(group.id.clone()))?;
        }
        self.check_group_cycles()?;

        let mut lane_ids = HashSet::with_capacity(self.lanes.len());
        for lane in &self.lanes {
            check_id(lane.id.as_str(), IdKind::Lane)?;
            if !lane_ids.insert(&lane.id) {
                return Err(BoardError::DuplicateLane {
                    id: lane.id.clone(),
                });
            }
            check_line(&lane.label, || TextField::LaneLabel(lane.id.clone()))?;
            check_group(&lane.group, &|| GroupMember::Lane(lane.id.clone()))?;
        }

        let mut node_ids = HashSet::with_capacity(self.nodes.len());
        for node in &self.nodes {
            check_id(node.id.as_str(), IdKind::Node)?;
            if !node_ids.insert(&node.id) {
                return Err(BoardError::DuplicateNode {
                    id: node.id.clone(),
                });
            }
            check_line(&node.label, || TextField::NodeLabel(node.id.clone()))?;
            if node.lane.is_some() && node.group.is_some() {
                return Err(BoardError::TwoContainers {
                    node: node.id.clone(),
                });
            }
            check_group(&node.group, &|| GroupMember::Node(node.id.clone()))?;
            if let Some(lane) = &node.lane {
                if !lane_ids.contains(lane) {
                    return Err(BoardError::DanglingLane {
                        node: node.id.clone(),
                        lane: lane.clone(),
                    });
                }
            }
        }

        let mut edge_ids = HashSet::with_capacity(self.edges.len());
        for edge in &self.edges {
            check_id(edge.id.as_str(), IdKind::Edge)?;
            if !edge_ids.insert(&edge.id) {
                return Err(BoardError::DuplicateEdge {
                    id: edge.id.clone(),
                });
            }
            if let Some(label) = &edge.label {
                check_line(label, || TextField::EdgeLabel(edge.id.clone()))?;
            }
            for end in [&edge.from, &edge.to] {
                if !node_ids.contains(end) {
                    return Err(BoardError::DanglingEdge {
                        edge: edge.id.clone(),
                        node: end.clone(),
                    });
                }
            }
        }
        Ok(())
    }

    /// Fails with a group that is inside itself, if there is one. Every group
    /// a group names must exist.
    ///
    /// It walks outwards in a loop and passes each group once: a board file is
    /// large enough to nest groups so deep that recursion would overflow the
    /// stack.
    fn check_group_cycles(&self) -> Result<(), BoardError> {
        let around: HashMap<&GroupId, Option<&GroupId>> = self
            .groups
            .iter()
            .map(|group| (&group.id, group.group.as_ref()))
            .collect();
        // Each group reached so far, with the group its walk started at.
        let mut reached_from: HashMap<&GroupId, &GroupId> = HashMap::with_capacity(around.len());
        for group in &self.groups {
            let mut next = Some(&group.id);
            while let Some(id) = next {
                match reached_from.get(id) {
                    // This walk has come back to a group it passed.
                    Some(start) if *start == &group.id => {
                        return Err(BoardError::GroupCycle { id: id.clone() })
                    }
                    // An earlier walk went on from here and ended.
                    Some(_) => break,
                    None => {
                        reached_from.insert(id, &group.id);
                        next = around.get(id).copied().flatten();
                    }
                }
            }
        }
        Ok(())
    }
}

/// Fails unless `id` matches `[a-z0-9][a-z0-9-]*` and is at most
/// [`MAX_BOARD_ID_BYTES`] bytes long.
pub(super) fn check_id(id: &str, kind: IdKind) -> Result<(), BoardError> {
    let mut bytes = id.bytes();
    let valid = id.len() <= MAX_BOARD_ID_BYTES
        && bytes
            .next()
            .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if valid {
        Ok(())
    } else {
        Err(BoardError::InvalidId {
            kind,
            id: id.to_owned(),
        })
    }
}

/// Fails when `text` is empty after trimming or contains a line break.
/// `field` names the text in the error; it is built only on failure.
pub(super) fn check_line(text: &str, field: impl FnOnce() -> TextField) -> Result<(), BoardError> {
    if text.trim().is_empty() {
        return Err(BoardError::EmptyText { field: field() });
    }
    if text.chars().any(is_line_break) {
        return Err(BoardError::LineBreak { field: field() });
    }
    Ok(())
}

/// The Unicode line terminators: LF, VT, FF, CR, NEL, LS and PS.
fn is_line_break(c: char) -> bool {
    matches!(
        c,
        '\n' | '\u{0B}' | '\u{0C}' | '\r' | '\u{85}' | '\u{2028}' | '\u{2029}'
    )
}
