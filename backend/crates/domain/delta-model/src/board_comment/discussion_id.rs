//! The identifier of a discussion.

use crate::board::IdMint;
use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of a discussion on a board: `t-` and a minted
    /// token, unique among every board's discussions.
    DiscussionId
}

impl DiscussionId {
    /// A fresh id, `t-<token>`, from `mint`.
    pub fn mint(mint: &mut impl IdMint) -> DiscussionId {
        DiscussionId(format!("t-{}", mint.fresh_token()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixed;

    impl IdMint for Fixed {
        fn fresh_token(&mut self) -> String {
            "1a2b".to_owned()
        }
    }

    #[test]
    fn a_minted_id_is_t_and_the_token() {
        assert_eq!(DiscussionId::mint(&mut Fixed).as_str(), "t-1a2b");
    }
}
