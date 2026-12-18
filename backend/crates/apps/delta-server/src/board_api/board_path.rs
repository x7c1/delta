//! A board's path relative to the session's working directory.

use std::fmt;

use super::PathRule;

/// The suffix every board file name ends in.
pub(super) const BOARD_FILE_SUFFIX: &str = ".board.json";

/// A path that names a board file below the session's working directory: it
/// is relative, uses `/` separators, has no empty, `.` or `..` component, and
/// ends in [`BOARD_FILE_SUFFIX`].
///
/// Built only by [`BoardPath::parse`], so holding one means the text rules
/// hold. Whether a component on disk is a symbolic link is checked separately,
/// against the filesystem (`board_target::locate`).
#[derive(Debug, Clone)]
pub(crate) struct BoardPath(String);

impl BoardPath {
    /// Checks `raw` against the text rules, reporting the first one broken.
    pub(super) fn parse(raw: &str) -> Result<Self, PathRule> {
        if raw.contains('\0') {
            return Err(PathRule::NulByte);
        }
        if raw.starts_with('/') {
            return Err(PathRule::Absolute);
        }
        if raw.contains('\\') {
            return Err(PathRule::Backslash);
        }
        for component in raw.split('/') {
            if component.is_empty() {
                return Err(PathRule::EmptyComponent);
            }
            if component == "." || component == ".." {
                return Err(PathRule::DotComponent);
            }
        }
        if !raw.ends_with(BOARD_FILE_SUFFIX) {
            return Err(PathRule::NotBoardFile);
        }
        Ok(BoardPath(raw.to_owned()))
    }

    /// The path as given, with `/` separators.
    pub(super) fn as_str(&self) -> &str {
        &self.0
    }

    /// The path's components, from the working directory down.
    pub(super) fn components(&self) -> impl Iterator<Item = &str> {
        self.0.split('/')
    }
}

impl fmt::Display for BoardPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_a_relative_board_file_path() {
        for raw in [
            "orders.board.json",
            "docs/design/orders.board.json",
            ".board.json",
            "a..b/x.board.json",
        ] {
            let path = BoardPath::parse(raw).unwrap();
            assert_eq!(path.as_str(), raw);
        }
        let path = BoardPath::parse("docs/orders.board.json").unwrap();
        assert_eq!(
            path.components().collect::<Vec<_>>(),
            ["docs", "orders.board.json"]
        );
    }

    #[test]
    fn refuses_each_broken_rule() {
        let rule = |raw: &str| BoardPath::parse(raw).unwrap_err();
        assert!(matches!(rule("/etc/x.board.json"), PathRule::Absolute));
        assert!(matches!(rule("docs\\x.board.json"), PathRule::Backslash));
        assert!(matches!(rule("x\0.board.json"), PathRule::NulByte));
        assert!(matches!(rule(""), PathRule::EmptyComponent));
        assert!(matches!(
            rule("docs//x.board.json"),
            PathRule::EmptyComponent
        ));
        assert!(matches!(rule("docs/"), PathRule::EmptyComponent));
        assert!(matches!(rule("../x.board.json"), PathRule::DotComponent));
        assert!(matches!(
            rule("docs/../x.board.json"),
            PathRule::DotComponent
        ));
        assert!(matches!(rule("./x.board.json"), PathRule::DotComponent));
        assert!(matches!(rule("x.json"), PathRule::NotBoardFile));
        assert!(matches!(rule("x.board.json/y"), PathRule::NotBoardFile));
    }
}
