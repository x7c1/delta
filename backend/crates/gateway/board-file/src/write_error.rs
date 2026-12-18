//! What can go wrong writing a board file.

use std::path::PathBuf;

use thiserror::Error;

/// Why [`crate::write()`] did not write a board.
#[derive(Debug, Error)]
pub enum WriteError {
    /// The target path is a symbolic link; writing through it could land
    /// outside the repository.
    #[error("refusing to write board file {}: it is a symbolic link", path.display())]
    SymbolicLink { path: PathBuf },

    /// Creating, writing or renaming the file failed.
    #[error("cannot write board file {}: {source}", path.display())]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}
