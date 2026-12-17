//! The credentials file a session's `delta-board` reads.

use std::ffi::OsString;
use std::io::Read as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::BoardCliError;

/// The environment variable that holds the path of the credentials file.
pub const CREDENTIALS_VAR: &str = "DELTA_BOARD_CREDENTIALS";

/// The most bytes read from a credentials file; a real one is a few hundred.
const MAX_FILE_BYTES: u64 = 64 * 1024;

/// What `delta-board` needs to reach the board API for one session, kept in a
/// JSON file whose path is in [`CREDENTIALS_VAR`]:
///
/// ```json
/// {"url": "http://127.0.0.1:7878", "token": "…", "workdir": "/home/me/repo"}
/// ```
///
/// The server writes it with [`Credentials::render`] when it starts a session;
/// the command reads it with [`Credentials::load`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Credentials {
    /// The server's origin, `http://<host>:<port>`.
    pub url: String,
    /// The session's board token.
    pub token: String,
    /// The session's working directory, which board paths are relative to.
    pub workdir: String,
}

impl Credentials {
    /// The file's content: one line of JSON.
    pub fn render(&self) -> String {
        // A struct of strings always serializes.
        serde_json::to_string(self).expect("credentials serialize")
    }

    /// Read the credentials file named by [`CREDENTIALS_VAR`], looked up
    /// through `env`.
    ///
    /// Refused when the variable is unset or empty, the file is missing or
    /// unreadable, it is not owner-only on Unix (any group or other
    /// permission bit set), or its content is not a credentials object with a
    /// usable token.
    pub fn load(env: &dyn Fn(&str) -> Option<OsString>) -> Result<Credentials, BoardCliError> {
        let path = env(CREDENTIALS_VAR)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .ok_or(BoardCliError::NotInSession)?;
        let text = read_owner_only(&path)?;
        let credentials: Credentials =
            serde_json::from_str(&text).map_err(|source| BoardCliError::CredentialsMalformed {
                path: path.clone(),
                source,
            })?;
        // The token goes into a request header, so a line break in it would
        // end the header.
        if credentials.token.is_empty() || credentials.token.chars().any(char::is_control) {
            return Err(BoardCliError::UnusableToken { path });
        }
        Ok(credentials)
    }
}

/// The content of the file at `path`, refused when others may read it.
fn read_owner_only(path: &Path) -> Result<String, BoardCliError> {
    let unreadable = |source| BoardCliError::CredentialsUnreadable {
        path: path.to_owned(),
        source,
    };
    let file = std::fs::File::open(path).map_err(|source| {
        if source.kind() == std::io::ErrorKind::NotFound {
            BoardCliError::NoCredentialsFile {
                path: path.to_owned(),
            }
        } else {
            unreadable(source)
        }
    })?;
    // The mode of the file opened, not of whatever is at the path later.
    let metadata = file.metadata().map_err(unreadable)?;
    check_owner_only(path, &metadata)?;
    let mut text = String::new();
    file.take(MAX_FILE_BYTES)
        .read_to_string(&mut text)
        .map_err(unreadable)?;
    Ok(text)
}

#[cfg(unix)]
fn check_owner_only(path: &Path, metadata: &std::fs::Metadata) -> Result<(), BoardCliError> {
    use std::os::unix::fs::PermissionsExt as _;
    let mode = metadata.permissions().mode() & 0o777;
    if mode & 0o077 != 0 {
        return Err(BoardCliError::CredentialsExposed {
            path: path.to_owned(),
            mode,
        });
    }
    Ok(())
}

#[cfg(not(unix))]
fn check_owner_only(_path: &Path, _metadata: &std::fs::Metadata) -> Result<(), BoardCliError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Credentials {
        Credentials {
            url: "http://127.0.0.1:7878".into(),
            token: "tok".into(),
            workdir: "/home/me/repo".into(),
        }
    }

    fn env_with(path: Option<&Path>) -> impl Fn(&str) -> Option<OsString> + '_ {
        move |name| {
            assert_eq!(name, CREDENTIALS_VAR);
            path.map(|path| path.as_os_str().to_owned())
        }
    }

    fn write_file(dir: &Path, content: &str, mode: u32) -> PathBuf {
        let path = dir.join("board-credentials.json");
        std::fs::write(&path, content).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        }
        #[cfg(not(unix))]
        let _ = mode;
        path
    }

    #[test]
    fn renders_one_line_of_json_that_loads_back() {
        let rendered = sample().render();
        assert!(!rendered.contains('\n'));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&rendered).unwrap(),
            serde_json::json!({
                "url": "http://127.0.0.1:7878",
                "token": "tok",
                "workdir": "/home/me/repo",
            }),
        );
        let dir = tempfile::tempdir().unwrap();
        let path = write_file(dir.path(), &rendered, 0o600);
        assert_eq!(Credentials::load(&env_with(Some(&path))).unwrap(), sample());
    }

    #[test]
    fn an_unset_or_empty_variable_is_not_a_session() {
        let err = Credentials::load(&env_with(None)).unwrap_err();
        assert!(matches!(err, BoardCliError::NotInSession));
        assert!(err.to_string().contains("only inside a delta session"));
        let empty = |_: &str| Some(OsString::new());
        assert!(matches!(
            Credentials::load(&empty),
            Err(BoardCliError::NotInSession)
        ));
    }

    #[test]
    fn a_missing_file_is_not_a_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("absent.json");
        let err = Credentials::load(&env_with(Some(&path))).unwrap_err();
        assert!(matches!(err, BoardCliError::NoCredentialsFile { .. }));
        assert!(err.to_string().contains("only inside a delta session"));
        assert!(err.to_string().contains(&path.display().to_string()));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_others_may_read_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        for mode in [0o640, 0o604, 0o660, 0o644, 0o610] {
            let path = write_file(dir.path(), &sample().render(), mode);
            let err = Credentials::load(&env_with(Some(&path))).unwrap_err();
            assert!(
                matches!(err, BoardCliError::CredentialsExposed { mode: found, .. } if found == mode),
                "{mode:o}: {err}"
            );
        }
        let path = write_file(dir.path(), &sample().render(), 0o400);
        assert_eq!(Credentials::load(&env_with(Some(&path))).unwrap(), sample());
    }

    #[test]
    fn a_file_without_credentials_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = write_file(dir.path(), "{\"url\": \"http://127.0.0.1:1\"}", 0o600);
        assert!(matches!(
            Credentials::load(&env_with(Some(&path))),
            Err(BoardCliError::CredentialsMalformed { .. })
        ));
        let broken = Credentials {
            token: "a\r\nX-Evil: 1".into(),
            ..sample()
        };
        let path = write_file(dir.path(), &broken.render(), 0o600);
        assert!(matches!(
            Credentials::load(&env_with(Some(&path))),
            Err(BoardCliError::UnusableToken { .. })
        ));
    }
}
