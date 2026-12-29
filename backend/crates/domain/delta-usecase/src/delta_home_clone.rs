//! What erasing everything would do to one of Delta's clones under its home.

use crate::session_removal::KeepReason;

/// One of Delta's clones under its home, as erasing everything would settle
/// it: removed, or kept with the reason. The preview the Storage settings
/// show before the erase is confirmed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeltaHomeClone {
    /// The clone's resolved path, as the erase reports it.
    pub path: String,
    /// Why erasing would keep it — it holds work, or checking it failed —
    /// or `None` when erasing would remove it.
    pub kept: Option<KeepReason>,
}
