//! The layout Delta last drew a board with.
//!
//! A board holds no coordinates (see [`crate::Board`]): where its nodes go on
//! screen is Delta's to decide, not the repository's. The browser's board pane
//! decides it, and keeps the last layout of each board with Delta so a reload
//! draws the same picture. The layout is the pane's own data: Delta stores it
//! and hands it back without reading it.

/// The kept layout of one board, keyed by the board's id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardLayout {
    /// Names the layout that produced [`Self::layout`], as the pane wrote it,
    /// so a pane that lays boards out differently can ignore a layout it does
    /// not recognise. Never interpreted by Delta.
    pub engine: String,
    /// The layout as JSON text: always a JSON object, stored as given.
    pub layout: String,
    /// ISO-8601 timestamp of the save that wrote it.
    pub updated_at: String,
}
