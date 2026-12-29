use crate::board::IdMint;

/// Hands out `t1`, `t2`, … in order.
pub(crate) struct CountingMint(pub(crate) usize);

impl IdMint for CountingMint {
    fn fresh_token(&mut self) -> String {
        self.0 += 1;
        format!("t{}", self.0)
    }
}
