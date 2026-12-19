//! The text of a comment.

use std::fmt;

/// The most characters a comment's body may have.
pub const MAX_COMMENT_BODY_CHARS: usize = 4000;

/// The text of a comment: not empty after trimming, at most
/// [`MAX_COMMENT_BODY_CHARS`] characters, and free to span lines. Stored as
/// given, untrimmed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommentBody(String);

impl CommentBody {
    /// `text` as a comment's body, or why it cannot be one.
    pub fn parse(text: String) -> Result<CommentBody, CommentBodyError> {
        if text.trim().is_empty() {
            return Err(CommentBodyError::Empty);
        }
        let chars = text.chars().count();
        if chars > MAX_COMMENT_BODY_CHARS {
            return Err(CommentBodyError::TooLong { chars });
        }
        Ok(CommentBody(text))
    }

    /// Borrow the text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Why a text cannot be a comment's body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommentBodyError {
    /// It is empty after trimming.
    Empty,
    /// It has more than [`MAX_COMMENT_BODY_CHARS`] characters.
    TooLong { chars: usize },
}

impl fmt::Display for CommentBodyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CommentBodyError::Empty => f.write_str("the comment is empty"),
            CommentBodyError::TooLong { chars } => write!(
                f,
                "the comment has {chars} characters; at most {MAX_COMMENT_BODY_CHARS} are allowed"
            ),
        }
    }
}

impl std::error::Error for CommentBodyError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_body_may_span_lines_and_is_kept_as_given() {
        let body = CommentBody::parse(" why\nthis? ".to_owned()).unwrap();
        assert_eq!(body.as_str(), " why\nthis? ");
    }

    #[test]
    fn an_empty_body_is_refused() {
        for text in ["", "  ", "\n\t"] {
            assert_eq!(
                CommentBody::parse(text.to_owned()),
                Err(CommentBodyError::Empty)
            );
        }
    }

    #[test]
    fn the_length_is_counted_in_characters() {
        let longest = "é".repeat(MAX_COMMENT_BODY_CHARS);
        assert!(CommentBody::parse(longest.clone()).is_ok());
        let err = CommentBody::parse(format!("{longest}a")).unwrap_err();
        assert_eq!(
            err,
            CommentBodyError::TooLong {
                chars: MAX_COMMENT_BODY_CHARS + 1
            }
        );
        assert!(err.to_string().contains("at most 4000"), "{err}");
    }
}
