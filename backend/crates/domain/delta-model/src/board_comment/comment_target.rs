//! What a comment thread is about.

use crate::board::{Board, BoardError, EdgeId, EdgeMention, NodeId, NodeMention};

/// The node or edge of a board a comment thread is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommentTarget {
    Node(NodeId),
    Edge(EdgeId),
}

/// A thread's target as `board` has it now: the node with its label, or the
/// edge with its ends and its label.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommentTargetMention {
    Node(NodeMention),
    Edge(EdgeMention),
}

impl CommentTarget {
    /// The target as `board` has it now, or `None` when the board has no such
    /// node or edge.
    pub fn mention(&self, board: &Board) -> Option<CommentTargetMention> {
        match self {
            CommentTarget::Node(id) => board
                .node(id)
                .map(|_| CommentTargetMention::Node(board.mention_node(id))),
            CommentTarget::Edge(id) => board
                .edge(id)
                .map(|edge| CommentTargetMention::Edge(board.mention_edge(edge))),
        }
    }

    /// The target as `board` has it now, or the error an operation naming a
    /// missing node or edge is refused with.
    pub fn mention_on(&self, board: &Board) -> Result<CommentTargetMention, BoardError> {
        self.mention(board).ok_or_else(|| match self {
            CommentTarget::Node(id) => BoardError::UnknownNode { id: id.clone() },
            CommentTarget::Edge(id) => BoardError::UnknownEdge { id: id.clone() },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{Edge, Node};

    fn board() -> Board {
        let node = |id: &str, label: &str| Node {
            id: id.into(),
            label: label.to_owned(),
            note: None,
        };
        Board {
            id: "b-1".into(),
            title: "Orders".to_owned(),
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
    }
}
