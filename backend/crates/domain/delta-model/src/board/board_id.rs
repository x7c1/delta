//! The identifier of a board.

use crate::newtype::string_newtype;

use super::validate::check_id;
use super::{BoardError, IdKind};

string_newtype! {
    /// The identifier of a board, unique among the boards of a repository.
    BoardId
}

impl BoardId {
    /// `raw` as a board id, or [`BoardError::InvalidId`] when it breaks the id
    /// rule a board's own id is held to (see [`super::Board`]).
    ///
    /// For an id that arrives on its own, such as in a request path, rather
    /// than inside a board that [`super::Board::validate`] checks as a whole.
    pub fn parse(raw: &str) -> Result<BoardId, BoardError> {
        check_id(raw, IdKind::Board)?;
        Ok(BoardId::from(raw))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_accepts_an_id_a_board_may_have() {
        assert_eq!(BoardId::parse("b-1").unwrap().as_str(), "b-1");
    }

    #[test]
    fn parse_refuses_an_id_a_board_may_not_have() {
        for raw in ["", "B-1", "-b", "b/1", &"b".repeat(65)] {
            assert!(
                matches!(
                    BoardId::parse(raw),
                    Err(BoardError::InvalidId {
                        kind: IdKind::Board,
                        ..
                    })
                ),
                "{raw:?} should be refused"
            );
        }
    }
}
