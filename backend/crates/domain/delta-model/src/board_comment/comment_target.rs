//! What a comment thread is about.

use crate::board::{
    Board, BoardError, BoardIndex, EdgeId, EdgeMention, GroupId, GroupMention, LaneId, LaneMention,
    NodeId, NodeMention,
};

/// The node, edge, lane or group of a board a comment thread is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommentTarget {
    Node(NodeId),
    Edge(EdgeId),
    Lane(LaneId),
    Group(GroupId),
}

/// A thread's target as `board` has it now: the node, the lane or the
/// group with its label, or the edge with its ends and its label.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommentTargetMention {
    Node(NodeMention),
    Edge(EdgeMention),
    Lane(LaneMention),
    Group(GroupMention),
}

impl CommentTarget {
    /// The target as `board` has it now, or `None` when the board has no such
    /// node, edge, lane or group.
    pub fn mention(&self, board: &Board) -> Option<CommentTargetMention> {
        match self {
            CommentTarget::Node(id) => board
                .node(id)
                .map(|_| CommentTargetMention::Node(board.mention_node(id))),
            CommentTarget::Edge(id) => board
                .edge(id)
                .map(|edge| CommentTargetMention::Edge(board.mention_edge(edge))),
            CommentTarget::Lane(id) => board
                .lane(id)
                .map(|lane| CommentTargetMention::Lane(LaneMention::of(lane))),
            CommentTarget::Group(id) => board
                .group(id)
                .map(|group| CommentTargetMention::Group(GroupMention::of(group))),
        }
    }

    /// What [`CommentTarget::mention`] gives for the board `index` was built
    /// from, looked up in the index instead of by searching the board.
    pub fn mention_in(&self, index: &BoardIndex<'_>) -> Option<CommentTargetMention> {
        match self {
            CommentTarget::Node(id) => index
                .node(id)
                .map(|_| CommentTargetMention::Node(index.mention_node(id))),
            CommentTarget::Edge(id) => index
                .edge(id)
                .map(|edge| CommentTargetMention::Edge(index.mention_edge(edge))),
            CommentTarget::Lane(id) => index
                .lane(id)
                .map(|lane| CommentTargetMention::Lane(LaneMention::of(lane))),
            CommentTarget::Group(id) => index
                .group(id)
                .map(|group| CommentTargetMention::Group(GroupMention::of(group))),
        }
    }

    /// The target as `board` has it now, or the error an operation naming a
    /// missing node, edge, lane or group is refused with.
    pub fn mention_on(&self, board: &Board) -> Result<CommentTargetMention, BoardError> {
        self.mention(board).ok_or_else(|| match self {
            CommentTarget::Node(id) => BoardError::UnknownNode { id: id.clone() },
            CommentTarget::Edge(id) => BoardError::UnknownEdge { id: id.clone() },
            CommentTarget::Lane(id) => BoardError::UnknownLane { id: id.clone() },
            CommentTarget::Group(id) => BoardError::UnknownGroup { id: id.clone() },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{Edge, Group, Lane, Node};

    fn board() -> Board {
        let node = |id: &str, label: &str| Node {
            id: id.into(),
            label: label.to_owned(),
            note: None,
            lane: None,
            group: None,
        };
        Board {
            id: "b-1".into(),
            title: "Orders".to_owned(),
            groups: vec![Group {
                id: "vpc".into(),
                label: "VPC".to_owned(),
                group: None,
            }],
            lanes: vec![Lane {
                id: "backend".into(),
                label: "Backend".to_owned(),
                group: Some("vpc".into()),
            }],
            nodes: vec![node("api", "API"), node("q", "Queue")],
            edges: vec![Edge {
                id: "e-1".into(),
                from: "api".into(),
                to: "q".into(),
                label: Some("enqueues".to_owned()),
            }],
        }
    }

    #[test]
    fn a_target_on_the_board_is_named_as_the_board_has_it() {
        let board = board();
        assert_eq!(
            CommentTarget::Node("q".into()).mention(&board),
            Some(CommentTargetMention::Node(NodeMention {
                id: "q".into(),
                label: "Queue".to_owned(),
            }))
        );
        assert_eq!(
            CommentTarget::Lane("backend".into()).mention(&board),
            Some(CommentTargetMention::Lane(LaneMention {
                id: "backend".into(),
                label: "Backend".to_owned(),
            }))
        );
        assert_eq!(
            CommentTarget::Group("vpc".into()).mention(&board),
            Some(CommentTargetMention::Group(GroupMention {
                id: "vpc".into(),
                label: "VPC".to_owned(),
            }))
        );
        let Some(CommentTargetMention::Edge(edge)) =
            CommentTarget::Edge("e-1".into()).mention(&board)
        else {
            panic!("the edge is on the board");
        };
        assert_eq!(edge.from.label, "API");
        assert_eq!(edge.to.label, "Queue");
        assert_eq!(edge.label.as_deref(), Some("enqueues"));
    }

    #[test]
    fn a_target_resolved_through_the_index_is_named_as_mention_names_it() {
        let mut board = board();
        // An edge whose end is not on the board: its end falls back to its id.
        board.edges.push(Edge {
            id: "e-2".into(),
            from: "q".into(),
            to: "gone".into(),
            label: None,
        });
        let index = BoardIndex::new(&board);
        let targets = [
            CommentTarget::Node("api".into()),
            CommentTarget::Edge("e-1".into()),
            CommentTarget::Edge("e-2".into()),
            CommentTarget::Node("missing".into()),
            CommentTarget::Edge("missing".into()),
            CommentTarget::Node("e-1".into()),
            CommentTarget::Edge("api".into()),
            CommentTarget::Lane("backend".into()),
            CommentTarget::Lane("api".into()),
            CommentTarget::Group("vpc".into()),
            CommentTarget::Group("backend".into()),
        ];
        for target in &targets {
            assert_eq!(
                target.mention_in(&index),
                target.mention(&board),
                "{target:?}"
            );
        }
        let Some(CommentTargetMention::Edge(edge)) =
            CommentTarget::Edge("e-2".into()).mention_in(&index)
        else {
            panic!("the edge is on the board");
        };
        assert_eq!(edge.from.label, "Queue");
        assert_eq!(edge.to.label, "gone");
        assert_eq!(edge.label, None);
        assert_eq!(
            CommentTarget::Node("missing".into()).mention_in(&index),
            None
        );
        assert_eq!(
            CommentTarget::Edge("missing".into()).mention_in(&index),
            None
        );
    }

    #[test]
    fn a_target_off_the_board_is_refused_as_an_operation_naming_it_is() {
        let board = board();
        assert!(matches!(
            CommentTarget::Node("e-1".into()).mention_on(&board),
            Err(BoardError::UnknownNode { .. })
        ));
        assert!(matches!(
            CommentTarget::Edge("api".into()).mention_on(&board),
            Err(BoardError::UnknownEdge { .. })
        ));
        assert!(matches!(
            CommentTarget::Lane("api".into()).mention_on(&board),
            Err(BoardError::UnknownLane { .. })
        ));
        assert!(matches!(
            CommentTarget::Group("api".into()).mention_on(&board),
            Err(BoardError::UnknownGroup { .. })
        ));
    }
}
