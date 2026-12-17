//! Where the command runs, relative to the session's working directory.

use std::path::{Component, Path, PathBuf};

use crate::BoardCliError;

/// The command's current directory and the session's working directory,
/// which turn a board path as the agent gives it into the path the server
/// takes, and a path the server gives back into one the agent can use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Workspace {
    current_dir: PathBuf,
    workdir: PathBuf,
}

impl Workspace {
    /// The workspace of a command run in `current_dir` for a session working
    /// in `workdir`.
    ///
    /// The current directory comes from the operating system with every
    /// symbolic link resolved, while the session's working directory is kept
    /// as the session was started in it. When the current directory is not
    /// inside `workdir` as written but is inside it with its links resolved,
    /// the resolved form is used, so a link in the working directory's own
    /// path does not put every board outside it.
    pub fn new(current_dir: &Path, workdir: &Path) -> Workspace {
        let current_dir = normalize(current_dir);
        let mut workdir = normalize(workdir);
        if !current_dir.starts_with(&workdir) {
            if let Ok(resolved) = workdir.canonicalize() {
                if current_dir.starts_with(&resolved) {
                    workdir = resolved;
                }
            }
        }
        Workspace {
            current_dir,
            workdir,
        }
    }

    /// The path the server takes for `board`: `board` resolved against the
    /// current directory, its `.` and `..` components resolved lexically
    /// (without touching the filesystem), relative to the working directory,
    /// with `/` separators. Refused when it is outside the working directory.
    pub fn board_path(&self, board: &str) -> Result<String, BoardCliError> {
        let absolute = normalize(&self.current_dir.join(board));
        let relative =
            absolute
                .strip_prefix(&self.workdir)
                .map_err(|_| BoardCliError::OutsideWorkdir {
                    path: absolute.clone(),
                    workdir: self.workdir.clone(),
                })?;
        slash_separated(relative)
    }

    /// `server_path`, a path relative to the working directory as the server
    /// gives it, relative to the current directory instead.
    pub fn display(&self, server_path: &str) -> String {
        let target = normalize(&self.workdir.join(server_path));
        let relative = relative_to(&target, &self.current_dir);
        relative.to_string_lossy().into_owned()
    }
}

/// `path` with its `.` components removed and each `..` taking away the
/// component before it, without touching the filesystem. A `..` above the
/// root stays at the root; one at the start of a relative path is kept.
fn normalize(path: &Path) -> PathBuf {
    let mut parts: Vec<Component> = Vec::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => match parts.last() {
                Some(Component::Normal(_)) => {
                    parts.pop();
                }
                Some(Component::RootDir | Component::Prefix(_)) => {}
                Some(Component::ParentDir) | None => parts.push(component),
                Some(Component::CurDir) => unreachable!("`.` is never kept"),
            },
            other => parts.push(other),
        }
    }
    parts.iter().collect()
}

/// The path from `base` to `target`, both absolute and normalized: `..` for
/// each component of `base` past their common start, then the rest of
/// `target`. `.` when they are the same.
fn relative_to(target: &Path, base: &Path) -> PathBuf {
    let target: Vec<_> = target.components().collect();
    let base: Vec<_> = base.components().collect();
    let common = target.iter().zip(&base).take_while(|(a, b)| a == b).count();
    let mut relative = PathBuf::new();
    for _ in common..base.len() {
        relative.push("..");
    }
    for component in &target[common..] {
        relative.push(component);
    }
    if relative.as_os_str().is_empty() {
        relative.push(".");
    }
    relative
}

/// `relative` with `/` between its components.
fn slash_separated(relative: &Path) -> Result<String, BoardCliError> {
    let mut parts = Vec::new();
    for component in relative.components() {
        let part = component
            .as_os_str()
            .to_str()
            .ok_or_else(|| BoardCliError::NotUtf8 {
                path: relative.to_owned(),
            })?;
        parts.push(part);
    }
    Ok(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace(current_dir: &str) -> Workspace {
        Workspace::new(Path::new(current_dir), Path::new("/home/me/repo"))
    }

    #[test]
    fn a_relative_path_resolves_against_the_current_directory() {
        assert_eq!(
            workspace("/home/me/repo")
                .board_path("a.board.json")
                .unwrap(),
            "a.board.json"
        );
        assert_eq!(
            workspace("/home/me/repo/docs")
                .board_path("./design/a.board.json")
                .unwrap(),
            "docs/design/a.board.json"
        );
    }

    #[test]
    fn an_absolute_path_inside_the_workdir_is_taken() {
        assert_eq!(
            workspace("/tmp")
                .board_path("/home/me/repo/docs/a.board.json")
                .unwrap(),
            "docs/a.board.json"
        );
    }

    #[test]
    fn a_dot_dot_that_stays_inside_is_resolved() {
        assert_eq!(
            workspace("/home/me/repo/docs/deep")
                .board_path("../../src/../a.board.json")
                .unwrap(),
            "a.board.json"
        );
        assert_eq!(
            workspace("/home/me/repo")
                .board_path("/home/me/repo/x/../y/./a.board.json")
                .unwrap(),
            "y/a.board.json"
        );
    }

    #[test]
    fn a_path_that_leaves_the_workdir_is_refused() {
        for (current_dir, board) in [
            ("/home/me/repo", "../a.board.json"),
            ("/home/me/repo/docs", "../../repo2/a.board.json"),
            ("/home/me/repo", "/etc/a.board.json"),
            ("/home/me/repo", "/home/me/repo-other/a.board.json"),
            ("/home/me", "a.board.json"),
        ] {
            let err = workspace(current_dir).board_path(board).unwrap_err();
            assert!(
                matches!(err, BoardCliError::OutsideWorkdir { .. }),
                "{current_dir} {board}: {err}"
            );
            assert!(err.to_string().contains("/home/me/repo"), "{err}");
        }
    }

    #[test]
    fn dot_dot_above_the_root_stays_at_the_root() {
        assert_eq!(normalize(Path::new("/../a")), Path::new("/a"));
        assert_eq!(normalize(Path::new("../a/./b/..")), Path::new("../a"));
    }

    #[test]
    fn a_server_path_is_shown_relative_to_the_current_directory() {
        assert_eq!(
            workspace("/home/me/repo").display("docs/a.board.json"),
            "docs/a.board.json"
        );
        assert_eq!(
            workspace("/home/me/repo/docs").display("docs/a.board.json"),
            "a.board.json"
        );
        assert_eq!(
            workspace("/home/me/repo/src/deep").display("docs/a.board.json"),
            "../../docs/a.board.json"
        );
        assert_eq!(
            workspace("/home/me/repo").display("a.board.json"),
            "a.board.json"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_workdirs_own_path_is_resolved() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().canonicalize().unwrap().join("real");
        std::fs::create_dir_all(real.join("docs")).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        // The current directory as the OS reports it (links resolved), the
        // working directory as the session was started in it (through the link).
        let workspace = Workspace::new(&real.join("docs"), &link);
        assert_eq!(
            workspace.board_path("a.board.json").unwrap(),
            "docs/a.board.json"
        );
    }
}
