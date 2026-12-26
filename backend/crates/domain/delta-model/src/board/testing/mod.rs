//! Test helpers shared by the test modules of [`Board`](super::Board).

mod counting_mint;
pub(super) use counting_mint::CountingMint;

mod grouped_board;
pub(super) use grouped_board::{apply, lanes_in, mention, moved, place_of, refusal, sample};
