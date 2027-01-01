//! The size on disk of a directory tree: what Settings → Storage shows for
//! each of Delta's clones.

use std::path::{Path, PathBuf};

use super::FsWorkspace;
use crate::error::Error;

impl FsWorkspace {
    /// The bytes of every regular file under `path`, as
    /// [`delta_usecase::Workspace::dir_size`] describes: symlinks are counted
    /// as nothing and never followed, and an entry below `path` that cannot
    /// be read is skipped. Walks on a blocking thread, since a large tree
    /// takes a while.
    pub(super) async fn tree_size(&self, path: &str) -> Result<u64, Error> {
        let root = PathBuf::from(path);
        tokio::task::spawn_blocking(move || walk(&root))
            .await
            .map_err(|err| Error::Io(std::io::Error::other(err)))?
    }
}

/// Sum the regular files under `root`, which must be a readable directory.
fn walk(root: &Path) -> Result<u64, Error> {
    let meta = std::fs::symlink_metadata(root)?;
    if !meta.is_dir() {
        return Err(Error::Io(std::io::Error::other(format!(
            "{}: not a directory",
            root.display()
        ))));
    }
    let mut total = 0u64;
    let mut pending = vec![(root.to_path_buf(), true)];
    while let Some((dir, is_root)) = pending.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if is_root => return Err(err.into()),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            // `DirEntry::metadata` does not follow a symlink.
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                pending.push((entry.path(), false));
            } else if meta.is_file() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use delta_usecase::Workspace;

    use super::*;

    #[tokio::test]
    async fn counts_the_files_below_and_follows_no_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let tree = dir.path().join("clone");
        std::fs::create_dir_all(tree.join("nested")).unwrap();
        std::fs::write(tree.join("a.txt"), [0u8; 10]).unwrap();
        std::fs::write(tree.join("nested").join("b.txt"), [0u8; 32]).unwrap();
        let outside = dir.path().join("outside");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("big.bin"), [0u8; 4096]).unwrap();
        std::os::unix::fs::symlink(&outside, tree.join("link")).unwrap();

        let size = FsWorkspace::new()
            .dir_size(tree.to_str().unwrap())
            .await
            .unwrap();

        assert_eq!(size, 42);
    }

    #[tokio::test]
    async fn a_missing_directory_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("gone");

        assert!(FsWorkspace::new()
            .dir_size(missing.to_str().unwrap())
            .await
            .is_err());
    }
}
