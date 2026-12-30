//! Revalidating a read by a strong entity tag: the `ETag` a read answers,
//! and whether a request's `If-None-Match` names it.

use axum::http::{header, HeaderMap, HeaderValue};

/// The `ETag` header value of `tag` (a revision or a listing's version, hex
/// digits): `tag` as a strong entity tag, in the double quotes HTTP requires.
pub(super) fn entity_tag(tag: &str) -> HeaderValue {
    HeaderValue::from_str(&format!("\"{tag}\""))
        .expect("an entity tag here is hex digits, which are valid in a header value")
}

/// Whether one of the request's `If-None-Match` headers names `tag`, so the
/// read is answered `304` with no body.
pub(super) fn is_named_by(headers: &HeaderMap, tag: &str) -> bool {
    headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .any(|value| names_tag(value, tag))
}

/// Whether an `If-None-Match` header value names `tag`: one of its
/// comma-separated entity tags equals it, with or without the quotes and a
/// weak `W/` prefix, or it is `*`.
fn names_tag(value: &HeaderValue, tag: &str) -> bool {
    let Ok(value) = value.to_str() else {
        return false;
    };
    value.split(',').map(str::trim).any(|named| {
        if named == "*" {
            return true;
        }
        let named = named.strip_prefix("W/").unwrap_or(named);
        let named = named
            .strip_prefix('"')
            .and_then(|named| named.strip_suffix('"'))
            .unwrap_or(named);
        named == tag
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matches(value: &str) -> bool {
        names_tag(&HeaderValue::from_str(value).unwrap(), "abc123")
    }

    #[test]
    fn if_none_match_names_the_tag_in_any_of_its_spellings() {
        assert!(matches("\"abc123\""));
        assert!(matches("abc123"));
        assert!(matches("W/\"abc123\""));
        assert!(matches("\"old\", \"abc123\""));
        assert!(matches("*"));
    }

    #[test]
    fn if_none_match_of_another_tag_does_not_match() {
        assert!(!matches("\"old\""));
        assert!(!matches("\"abc1234\""));
        assert!(!matches(""));
    }
}
