//! [`PaneTokenMinter`]: hands out [`PaneToken`]s whose tmux session does not
//! exist yet.

use std::sync::atomic::{AtomicU64, Ordering};

use crate::error::Result;
use crate::ports::TmuxDriver;
use crate::PaneToken;

/// Mints [`PaneToken`]s as `delta-<n>` with a monotonic counter, skipping every
/// name whose tmux session is still alive.
///
/// The counter is atomic, so two concurrent mints never hand out the same name
/// without any external lock — a fresh spawn mints its token before taking the
/// registry mutex. The counter restarts at `delta-1` on every server start,
/// which is why [`Self::mint_free`] also probes tmux: see there.
///
/// Within one run a name is never handed out twice, whether this run minted it
/// or adopted it from a pane that survived the previous run: an adopted name is
/// [reserved](Self::reserve), which moves the counter past it. A launch is
/// identified by its pane token (its board credential is withdrawn by it, for
/// one), so a name reused after its pane was killed would let the old launch's
/// late events reach the new one.
#[derive(Debug)]
pub struct PaneTokenMinter {
    next: AtomicU64,
}

impl Default for PaneTokenMinter {
    fn default() -> Self {
        Self::new()
    }
}

impl PaneTokenMinter {
    /// Create a minter starting from `delta-1`.
    pub fn new() -> Self {
        Self {
            next: AtomicU64::new(1),
        }
    }

    /// Mint the next token whose tmux session does not exist, probing `tmux`
    /// with [`TmuxDriver::has_session`]. A probe failure is propagated.
    ///
    /// The counter resets on each server start, but `delta-<n>` tmux sessions
    /// from a previous run can survive a restart — they are detached, so
    /// stopping the server does not kill them. Creating a tmux session with a
    /// name that already exists fails with "duplicate session", which would
    /// fail the spawn. So any minted name whose tmux session is still alive is
    /// skipped in favour of the next one. The monotonic counter guarantees this
    /// terminates (there are finitely many surviving sessions) and that two
    /// concurrent callers never contend for the same name.
    pub async fn mint_free<T: TmuxDriver + ?Sized>(&self, tmux: &T) -> Result<PaneToken> {
        loop {
            let token = self.mint();
            if !tmux.has_session(token.as_str()).await? {
                return Ok(token);
            }
        }
    }

    /// Keep `token` — a name adopted from a pane that outlived the previous run
    /// — from ever being minted in this run: for `delta-<n>`, the counter moves
    /// past `n` if it has not already. A name of another form is ignored, since
    /// the minter never produces one.
    pub fn reserve(&self, token: &PaneToken) {
        if let Some(n) = token.minted_index() {
            self.next.fetch_max(n.saturating_add(1), Ordering::Relaxed);
        }
    }

    /// The next `delta-<n>`, without asking tmux whether it is taken. Private:
    /// every token leaving the minter goes through [`Self::mint_free`].
    fn mint(&self) -> PaneToken {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        PaneToken::minted(n)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::error::Error;
    use crate::interactor::FakeTmux;

    fn tmux_with_live(names: &[&str]) -> FakeTmux {
        FakeTmux {
            live: Mutex::new(names.iter().map(|n| (*n).to_owned()).collect()),
            ..Default::default()
        }
    }

    #[test]
    fn mints_monotonic_unique_tokens() {
        let minter = PaneTokenMinter::new();
        assert_eq!(minter.mint().as_str(), "delta-1");
        assert_eq!(minter.mint().as_str(), "delta-2");
        assert_eq!(minter.mint().as_str(), "delta-3");
    }

    #[test]
    fn default_and_new_start_at_the_same_token() {
        assert_eq!(PaneTokenMinter::default().mint().as_str(), "delta-1");
        assert_eq!(PaneTokenMinter::new().mint().as_str(), "delta-1");
    }

    #[test]
    fn token_is_a_valid_tmux_session_name() {
        // tmux session names must not contain `.` or `:`; `delta-<n>` never does.
        let token = PaneTokenMinter::new().mint();
        assert!(!token.as_str().contains('.'));
        assert!(!token.as_str().contains(':'));
    }

    #[tokio::test]
    async fn mint_free_skips_live_names_and_returns_the_next_free_one() {
        let minter = PaneTokenMinter::new();
        let tmux = tmux_with_live(&["delta-1", "delta-3"]);

        let first = minter.mint_free(&tmux).await.expect("probe succeeds");
        assert_eq!(first.as_str(), "delta-2", "the live delta-1 is skipped");

        let second = minter.mint_free(&tmux).await.expect("probe succeeds");
        assert_eq!(second.as_str(), "delta-4", "the live delta-3 is skipped");
    }

    #[tokio::test]
    async fn a_reserved_adopted_name_is_never_minted() {
        let minter = PaneTokenMinter::new();
        minter.reserve(&PaneToken::adopted("delta-5".to_owned()));

        let next = minter
            .mint_free(&FakeTmux::default())
            .await
            .expect("probe succeeds");
        let n = next.minted_index().expect("a minted token");
        assert!(n >= 6, "minted {next:?} at or below the reserved delta-5");
    }

    #[test]
    fn reserving_a_lower_name_does_not_move_the_counter_back() {
        let minter = PaneTokenMinter::new();
        minter.reserve(&PaneToken::adopted("delta-5".to_owned()));
        minter.reserve(&PaneToken::adopted("delta-2".to_owned()));
        assert_eq!(minter.mint().as_str(), "delta-6");
        assert_eq!(minter.mint().as_str(), "delta-7", "minting stays in order");
    }

    #[test]
    fn reserving_a_name_of_another_form_leaves_the_counter_unchanged() {
        let minter = PaneTokenMinter::new();
        for name in [
            "adapter-delta-9",
            "delta-",
            "delta-+9",
            "delta-9x",
            "other-9",
            "delta-99999999999999999999999",
        ] {
            minter.reserve(&PaneToken::adopted(name.to_owned()));
        }
        assert_eq!(minter.mint().as_str(), "delta-1");
    }

    #[tokio::test]
    async fn mint_free_propagates_a_probe_error() {
        let minter = PaneTokenMinter::new();
        let tmux = FakeTmux::default();
        tmux.fail_probes();

        let err = minter
            .mint_free(&tmux)
            .await
            .expect_err("a failed probe is not read as a free name");
        assert!(matches!(err, Error::Tmux(_)), "got {err:?}");
    }
}
