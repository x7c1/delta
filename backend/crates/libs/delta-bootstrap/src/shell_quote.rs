//! Quoting a value as one word for `sh`.

/// `value` as one single-quoted shell word: inside single quotes nothing is
/// special, and a `'` in the value closes the quote, adds an escaped `'` and
/// reopens it.
///
/// For a path Delta writes into a command `sh` runs — the session settings'
/// command entries, the board plugin's `bin/delta-board` — since the data
/// directory and the executable can be anywhere.
pub fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quoted_value_survives_the_shell_unchanged() {
        assert_eq!(shell_quote("plain"), "'plain'");
        assert_eq!(shell_quote("it's"), r"'it'\''s'");

        // The shell reads the quoted word back as the original value.
        let value = "/data/Delta's dir/$HOME `x` \\ \"q\"";
        let output = std::process::Command::new("sh")
            .arg("-c")
            .arg(format!("printf %s {}", shell_quote(value)))
            .output()
            .unwrap();
        assert_eq!(String::from_utf8(output.stdout).unwrap(), value);
    }
}
