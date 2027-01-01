//! What removing one of Delta's clones from Settings → Storage did.

use crate::session_removal::KeepReason;

/// What removing one of Delta's clones from Settings → Storage did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeltaCloneRemoval {
    /// The clone is gone. `trust_entry_kept` is why its `~/.claude.json`
    /// trust entry could not be forgotten, or `None` when it was.
    Removed { trust_entry_kept: Option<String> },
    /// The clone stays, for this reason, found when it was checked again
    /// right before the removal.
    Kept(KeepReason),
}
