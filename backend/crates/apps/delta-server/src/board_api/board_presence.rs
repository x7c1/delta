//! What is on disk at a board path.

/// What is on disk at a board path, as `board_target::locate` found it.
#[derive(Debug, Clone, Copy)]
pub(super) enum BoardPresence {
    /// A regular file.
    File,
    /// Something other than a regular file: a directory, a FIFO, a device.
    /// Never opened, since opening a FIFO would block.
    NotAFile,
    /// Nothing. `parent_exists` says whether the directory the file would
    /// go in exists, so a board can be created there.
    Missing { parent_exists: bool },
}
