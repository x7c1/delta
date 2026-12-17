//! The rules a board path must follow.

/// A rule a board path breaks. A board path names a `.board.json` file
/// relative to the session's working directory, and must not lead outside it.
#[derive(Debug, Clone, Copy)]
pub(crate) enum PathRule {
    /// The path is absolute; it must be relative to the working directory.
    Absolute,
    /// The path contains a backslash; components are separated by `/`.
    Backslash,
    /// The path contains a NUL byte, which no file name can hold.
    NulByte,
    /// The path has an empty component: it is empty, or has `//` or a
    /// trailing `/`.
    EmptyComponent,
    /// The path has a `.` or `..` component.
    DotComponent,
    /// The path does not end in `.board.json`.
    NotBoardFile,
    /// An existing component of the path is a symbolic link.
    SymbolicLink,
}

impl PathRule {
    /// The rule's stable name, the `kind` of the error body.
    pub(super) fn kind(self) -> &'static str {
        match self {
            PathRule::Absolute => "absolute",
            PathRule::Backslash => "backslash",
            PathRule::NulByte => "nul_byte",
            PathRule::EmptyComponent => "empty_component",
            PathRule::DotComponent => "dot_component",
            PathRule::NotBoardFile => "not_board_file",
            PathRule::SymbolicLink => "symbolic_link",
        }
    }

    /// What the rule asks for, as the error body's message says it.
    pub(super) fn message(self) -> &'static str {
        match self {
            PathRule::Absolute => {
                "a board path must be relative to the session's working directory"
            }
            PathRule::Backslash => "a board path separates its components with `/`, not `\\`",
            PathRule::NulByte => "a board path must not contain a NUL byte",
            PathRule::EmptyComponent => {
                "a board path must not be empty or have an empty component (`//` or a trailing `/`)"
            }
            PathRule::DotComponent => "a board path must not have a `.` or `..` component",
            PathRule::NotBoardFile => "a board path must end in `.board.json`",
            PathRule::SymbolicLink => "a board path must not pass through a symbolic link",
        }
    }
}
