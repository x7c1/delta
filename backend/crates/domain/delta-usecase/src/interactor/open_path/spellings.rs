//! The absolute paths a path written in a reply can stand for.

use std::path::Path;

/// The absolute paths to look for, in order: `path` as written, then without
/// the line number at its end. Empty when it cannot be made absolute.
pub(super) fn spellings(path: &str, base: Option<&str>, home: Option<&str>) -> Vec<String> {
    [Some(path), without_line_number(path)]
        .into_iter()
        .flatten()
        .filter_map(|path| absolute(path, base, home))
        .collect()
}

fn absolute(path: &str, base: Option<&str>, home: Option<&str>) -> Option<String> {
    let joined = if path == "~" {
        Path::new(home?).to_owned()
    } else if let Some(rest) = path.strip_prefix("~/") {
        Path::new(home?).join(rest)
    } else if Path::new(path).is_absolute() {
        Path::new(path).to_owned()
    } else {
        Path::new(base?).join(path)
    };
    joined
        .is_absolute()
        .then(|| joined.to_string_lossy().into_owned())
}

/// `path` without a trailing `:12`, `:12:5`, `:12-20`, `#L12` or `#L12-L20`,
/// or `None` when it has none.
fn without_line_number(path: &str) -> Option<&str> {
    let is_line = |text: &str| {
        text.starts_with(|c: char| c.is_ascii_digit())
            && text.chars().all(|c| c.is_ascii_digit() || c == '-')
    };
    if let Some((file, line)) = path.rsplit_once("#L") {
        return is_line(&line.replace('L', "")).then_some(file);
    }
    let (file, line) = path.rsplit_once(':')?;
    if !is_line(line) {
        return None;
    }
    match file.rsplit_once(':') {
        Some((file, line)) if is_line(line) => Some(file),
        _ => Some(file),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(path: &str) -> Vec<String> {
        spellings(path, Some("/work"), Some("/home/me"))
    }

    #[test]
    fn a_path_is_made_absolute() {
        assert_eq!(all("/tmp/a b.png"), ["/tmp/a b.png"]);
        assert_eq!(all("~/a.png"), ["/home/me/a.png"]);
        assert_eq!(all("src/a.rs"), ["/work/src/a.rs"]);
        assert_eq!(all("~other/a"), ["/work/~other/a"]);
    }

    #[test]
    fn a_line_number_is_dropped_second() {
        for line in [":12", ":12:5", ":12-20", "#L12", "#L12-L20"] {
            assert_eq!(
                all(&format!("a.rs{line}")),
                [format!("/work/a.rs{line}"), "/work/a.rs".to_owned()],
            );
        }
        assert_eq!(all("a.rs:main"), ["/work/a.rs:main"]);
    }

    #[test]
    fn what_cannot_be_made_absolute_stands_for_nothing() {
        assert!(spellings("a.rs", None, None).is_empty());
        assert!(spellings("~/a.rs", Some("/work"), None).is_empty());
        assert!(spellings("a.rs", Some("work"), None).is_empty());
    }
}
