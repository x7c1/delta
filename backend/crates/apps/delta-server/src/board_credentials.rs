//! Board credentials: handing each Claude session Delta launches or re-adopts
//! the board token and the board plugin, and taking the token back when the
//! session ends.
//!
//! Every launch (a fresh spawn or a resume) asks for the session's credential
//! through the use case's [`BoardCredentialIssuer`] port. [`BoardCredentials`]
//! answers by minting the session's token ([`BoardTokens::mint`], which
//! replaces the token a resumed session's last life held) and writing it, with
//! the server's URL and the session's working directory, to the session's
//! credentials file — owner-only (`0600`) in an owner-only (`0700`) directory.
//! The launch then starts `claude` with `--plugin-dir <board plugin>` and the
//! file's path in `DELTA_BOARD_CREDENTIALS`.
//!
//! Adopting a Claude pane that survived a restart asks again, since that
//! pane's token died with the earlier run. The pane's environment cannot
//! change, so the file must go where it already points: it does, because the
//! path is [`DataLayout::board_credentials`] of the port and the session id
//! alone, and a surviving pane whose server could not get its previous port
//! back is ended at boot rather than adopted.
//!
//! When the server learns that a session ended — it closed, was removed, or
//! its launch failed — [`BoardCredentials::withdraw_if_ended`] revokes the
//! token and removes the file, so every path that ends a session is covered
//! by the events it already broadcasts. A credential belongs to one launch,
//! named by its pane's tmux session, and a close or a failed launch names the
//! pane it ended: those events are published asynchronously, so the end of a
//! launch can arrive after the session was reopened under the same id and
//! issued the next launch's credential, which the late event must leave
//! alone. Only an event that names no launch (a removal of the whole session,
//! say) withdraws whatever the session holds. At start, [`BoardCredentials::prepare`]
//! writes the board plugin and removes every credentials file an earlier run
//! left: tokens live in memory only, so theirs died with that run. Sessions
//! re-adopted at boot are issued theirs again, as above.

use std::collections::HashMap;
use std::fs::{DirBuilder, OpenOptions};
use std::io::{ErrorKind, Write as _};
use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use board_client::{Credentials, CREDENTIALS_VAR};
use delta_bootstrap::DataLayout;
use delta_usecase::{BoardCredential, BoardCredentialIssuer, SessionEvent, SessionId};

use crate::board_plugin::write_board_plugin;
use crate::board_tokens::BoardTokens;

/// The mode of the credentials directory, and of a missing settings directory
/// this module creates: owner-only.
const CREDENTIALS_DIR_MODE: u32 = 0o700;

/// A credentials file's mode: read and write for the owner only, which the
/// board command insists on.
const CREDENTIALS_FILE_MODE: u32 = 0o600;

/// The board tokens of the sessions, and — once the server knows where its
/// files go — the board plugin and the credentials files that hand the tokens
/// to the sessions.
#[derive(Debug)]
pub struct BoardCredentials {
    tokens: BoardTokens,
    /// The launch — its pane's tmux session — each session's current
    /// credential was issued to.
    ///
    /// The lock is held across a whole issue and a whole withdrawal, so a
    /// withdrawal cannot decide the credential is the ending launch's and then
    /// revoke the one a concurrent reopen issued in between.
    launches: Mutex<HashMap<SessionId, String>>,
    /// Where the plugin and the credentials files go, and the URL the files
    /// name; `None` for a state that hands no session a credential (one built
    /// from an interactor in a test), which still keeps tokens and revokes
    /// them when a session ends.
    files: Option<CredentialFiles>,
}

/// Where a server's board files go.
#[derive(Debug)]
struct CredentialFiles {
    layout: DataLayout,
    port: u16,
}

impl BoardCredentials {
    /// Tokens only: no plugin, no credentials files.
    pub(crate) fn in_memory() -> Self {
        Self {
            tokens: BoardTokens::new(),
            launches: Mutex::default(),
            files: None,
        }
    }

    /// Tokens, with the plugin and the credentials files of a server on
    /// `port` in `layout`'s data directory.
    pub(crate) fn with_files(layout: DataLayout, port: u16) -> Self {
        Self {
            tokens: BoardTokens::new(),
            launches: Mutex::default(),
            files: Some(CredentialFiles { layout, port }),
        }
    }

    /// The board tokens.
    pub(crate) fn tokens(&self) -> &BoardTokens {
        &self.tokens
    }

    /// At server start: write the board plugin, whose `bin/delta-board` runs
    /// `executable board …`, and remove every credentials file an earlier run
    /// left. A no-op without files.
    pub(crate) fn prepare(&self, executable: &Path) -> std::io::Result<()> {
        let Some(files) = &self.files else {
            return Ok(());
        };
        let settings_dir = files.layout.settings_dir();
        ensure_real_dir(&settings_dir).map_err(|source| {
            std::io::Error::new(
                source.kind(),
                WriteFailure {
                    path: settings_dir,
                    source,
                },
            )
        })?;
        write_board_plugin(&files.layout.board_plugin(files.port), executable)?;
        let stale = files.layout.board_credentials_dir(files.port);
        match std::fs::remove_dir_all(&stale) {
            Ok(()) => tracing::info!(
                dir = %stale.display(),
                "removed the board credentials an earlier run left"
            ),
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => return Err(err),
        }
        Ok(())
    }

    /// The credentials file of `session`, when this server writes them.
    pub fn credentials_path(&self, session: &SessionId) -> Option<PathBuf> {
        self.files
            .as_ref()
            .map(|files| files.layout.board_credentials(files.port, session.as_str()))
    }

    /// Withdraw the credential of the session `event` says ended: it closed,
    /// was removed, or its launch failed.
    ///
    /// A close or a failed launch that names its pane withdraws the credential
    /// only when that launch is the one it was issued to: one that names an
    /// earlier launch of a session reopened since leaves the new credential
    /// alone. An event that names no launch — a removal, or a close of an
    /// adapter-backed session or of one with nothing bound — withdraws
    /// whatever the session holds.
    pub(crate) fn withdraw_if_ended(&self, event: &SessionEvent) {
        let (session, launch) = match event {
            SessionEvent::SessionClosed {
                session_id,
                pane_token,
            }
            | SessionEvent::SpawnFailed {
                session_id,
                pane_token,
                ..
            } => (session_id, pane_token.as_deref()),
            SessionEvent::SessionRemoved { session_id } => (session_id, None),
            _ => return,
        };
        let mut launches = self.launches();
        if let (Some(ended), Some(current)) = (launch, launches.get(session)) {
            if ended != current {
                tracing::debug!(
                    session_id = %session,
                    ended_launch = ended,
                    current_launch = %current,
                    "an earlier launch of a reopened session ended; keeping the \
                     board credential of the current one"
                );
                return;
            }
        }
        launches.remove(session);
        self.withdraw_unlocked(session);
    }

    /// Revoke `session`'s token and remove its credentials file, with the
    /// launches lock held by the caller. A file that cannot be removed is
    /// logged; its token is revoked either way, so the file holds nothing
    /// usable.
    fn withdraw_unlocked(&self, session: &SessionId) {
        self.tokens.revoke(session);
        let Some(path) = self.credentials_path(session) else {
            return;
        };
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => tracing::warn!(
                session_id = %session,
                path = %path.display(),
                "could not remove a session's board credentials file: {err}"
            ),
        }
    }

    /// Mint `session`'s token and write its credentials file; see
    /// [`BoardCredentialIssuer::issue`].
    fn issue_with(
        &self,
        files: &CredentialFiles,
        session: &SessionId,
        workdir: &str,
    ) -> Result<BoardCredential, WriteFailure> {
        let path = files.layout.board_credentials(files.port, session.as_str());
        let credentials = Credentials {
            url: format!("http://127.0.0.1:{}", files.port),
            token: self.tokens.mint(session),
            workdir: workdir.to_owned(),
        };
        let settings_dir = files.layout.settings_dir();
        ensure_real_dir(&settings_dir).map_err(|source| WriteFailure {
            path: settings_dir,
            source,
        })?;
        let dir = files.layout.board_credentials_dir(files.port);
        ensure_private_dir(&dir).map_err(|source| WriteFailure { path: dir, source })?;
        write_private_file(&path, &credentials.render()).map_err(|source| WriteFailure {
            path: path.clone(),
            source,
        })?;
        Ok(BoardCredential {
            plugin_dir: files
                .layout
                .board_plugin(files.port)
                .to_string_lossy()
                .into_owned(),
            credentials_var: CREDENTIALS_VAR.to_owned(),
            credentials_path: path.to_string_lossy().into_owned(),
        })
    }

    /// The launch each session's current credential belongs to, taking over a
    /// poisoned lock: every update is a single map operation made alongside
    /// the token's, so a panic elsewhere cannot leave the map half-changed.
    fn launches(&self) -> MutexGuard<'_, HashMap<SessionId, String>> {
        self.launches.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl BoardCredentialIssuer for BoardCredentials {
    fn issue(
        &self,
        session: &SessionId,
        pane_token: &str,
        workdir: &str,
    ) -> delta_usecase::Result<BoardCredential> {
        let Some(files) = &self.files else {
            return Err(delta_usecase::Error::BoardCredential {
                session: session.as_str().to_owned(),
                cause: "this server writes no board credentials files".into(),
            });
        };
        let mut launches = self.launches();
        match self.issue_with(files, session, workdir) {
            Ok(credential) => {
                launches.insert(session.clone(), pane_token.to_owned());
                Ok(credential)
            }
            Err(err) => {
                // Nothing is left issued: the token minted for the file is
                // revoked with it, and it replaced whatever the session held.
                launches.remove(session);
                self.withdraw_unlocked(session);
                Err(delta_usecase::Error::BoardCredential {
                    session: session.as_str().to_owned(),
                    cause: Box::new(err),
                })
            }
        }
    }
}

/// A credentials file, or a directory it goes in, that could not be written:
/// the I/O error names no path, so this says which one failed. Its text
/// names the path alone and leaves the I/O error to its `source`, so a
/// renderer that walks the chain (`delta_usecase::with_causes`, `anyhow`'s
/// `{:#}`) names the I/O error once.
#[derive(Debug)]
struct WriteFailure {
    path: PathBuf,
    source: std::io::Error,
}

impl std::fmt::Display for WriteFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.path.display())
    }
}

impl std::error::Error for WriteFailure {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.source)
    }
}

/// Create `dir` owner-only, or make an existing one owner-only. A symlink in
/// its place is refused: a credentials file must not land in a directory of
/// someone else's choosing.
fn ensure_private_dir(dir: &Path) -> std::io::Result<()> {
    let meta = ensure_real_dir(dir)?;
    if meta.permissions().mode() & 0o777 != CREDENTIALS_DIR_MODE {
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(CREDENTIALS_DIR_MODE))?;
    }
    Ok(())
}

/// Create `dir` owner-only if it is missing, and refuse a symlink in its
/// place, but leave the mode of an existing directory alone. This is how the
/// settings directory is treated wherever Delta writes into it: an existing
/// one may not be Delta's to tighten (see `docs/guides/security.md`).
fn ensure_real_dir(dir: &Path) -> std::io::Result<std::fs::Metadata> {
    DirBuilder::new()
        .recursive(true)
        .mode(CREDENTIALS_DIR_MODE)
        .create(dir)?;
    let meta = std::fs::symlink_metadata(dir)?;
    if !meta.is_dir() {
        // No path here: the caller's `WriteFailure` names it.
        return Err(std::io::Error::new(
            ErrorKind::NotADirectory,
            "not a directory (a symlink is refused)",
        ));
    }
    Ok(meta)
}

/// Write `contents` to `path` owner-only, replacing any file there: it is
/// removed and the new one created exclusively, so its mode is always the one
/// set here and a symlink planted in its place is never followed.
fn write_private_file(path: &Path, contents: &str) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(err),
    }
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(CREDENTIALS_FILE_MODE)
        .open(path)?;
    file.write_all(contents.as_bytes())?;
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn prepare_writes_the_plugin_and_removes_stale_credentials() {
        let root = tempfile::tempdir().unwrap();
        let layout = DataLayout::new(root.path());
        let stale = layout.board_credentials(7878, "old-session");
        std::fs::create_dir_all(stale.parent().unwrap()).unwrap();
        std::fs::write(&stale, "{}").unwrap();
        let credentials = BoardCredentials::with_files(layout.clone(), 7878);

        credentials
            .prepare(Path::new("/usr/bin/delta-server"))
            .unwrap();

        assert!(!stale.exists(), "an earlier run's credentials are removed");
        let command = layout.board_plugin(7878).join("bin/delta-board");
        assert_eq!(mode(&command), 0o755);
    }

    #[test]
    fn prepare_creates_a_missing_settings_dir_owner_only() {
        let root = tempfile::tempdir().unwrap();
        let layout = DataLayout::new(root.path());
        let credentials = BoardCredentials::with_files(layout.clone(), 7878);

        credentials
            .prepare(Path::new("/usr/bin/delta-server"))
            .unwrap();

        assert_eq!(mode(&layout.settings_dir()), 0o700);
    }

    #[test]
    fn an_existing_settings_dir_keeps_its_mode() {
        let root = tempfile::tempdir().unwrap();
        let layout = DataLayout::new(root.path());
        std::fs::create_dir_all(layout.settings_dir()).unwrap();
        std::fs::set_permissions(
            layout.settings_dir(),
            std::fs::Permissions::from_mode(0o750),
        )
        .unwrap();
        let credentials = BoardCredentials::with_files(layout.clone(), 7878);

        credentials
            .prepare(Path::new("/usr/bin/delta-server"))
            .unwrap();
        credentials
            .issue(&SessionId::from("sess-a"), "delta-1", "/work")
            .unwrap();

        assert_eq!(
            mode(&layout.settings_dir()),
            0o750,
            "an existing settings directory is not tightened"
        );
        assert_eq!(mode(&layout.board_credentials_dir(7878)), 0o700);
    }

    #[test]
    fn a_file_that_cannot_be_written_leaves_no_token() {
        let root = tempfile::tempdir().unwrap();
        let layout = DataLayout::new(root.path());
        // A file where the credentials directory should be.
        std::fs::create_dir_all(layout.settings_dir()).unwrap();
        std::fs::write(layout.board_credentials_dir(1), "not a directory").unwrap();
        let credentials = BoardCredentials::with_files(layout.clone(), 1);
        let session = SessionId::from("sess-a");

        let err = credentials.issue(&session, "delta-1", "/work").unwrap_err();

        let delta_usecase::Error::BoardCredential { cause, .. } = &err else {
            panic!("unexpected error: {err:?}");
        };
        let failure = cause
            .downcast_ref::<WriteFailure>()
            .unwrap_or_else(|| panic!("unexpected cause: {cause:?}"));
        assert_eq!(
            failure.path,
            layout.board_credentials_dir(1),
            "the cause names the directory that could not be made"
        );
        assert!(
            std::error::Error::source(failure).is_some_and(|source| source.is::<std::io::Error>()),
            "the I/O failure is kept as the source: {failure:?}"
        );
        assert!(credentials.tokens().is_empty(), "no token is left minted");
    }

    #[test]
    fn a_symlinked_credentials_dir_is_refused_naming_it_once() {
        let root = tempfile::tempdir().unwrap();
        let layout = DataLayout::new(root.path());
        let elsewhere = root.path().join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::create_dir_all(layout.settings_dir()).unwrap();
        std::os::unix::fs::symlink(&elsewhere, layout.board_credentials_dir(1)).unwrap();
        let credentials = BoardCredentials::with_files(layout.clone(), 1);

        let err = credentials
            .issue(&SessionId::from("sess-a"), "delta-1", "/work")
            .unwrap_err();

        let delta_usecase::Error::BoardCredential { cause, .. } = &err else {
            panic!("unexpected error: {err:?}");
        };
        let failure = cause
            .downcast_ref::<WriteFailure>()
            .unwrap_or_else(|| panic!("unexpected cause: {cause:?}"));
        assert_eq!(failure.source.kind(), ErrorKind::NotADirectory);
        let dir = layout.board_credentials_dir(1).display().to_string();
        let rendered = delta_usecase::with_causes(&err);
        assert_eq!(
            rendered.matches(&dir).count(),
            1,
            "the path is named once: {rendered}"
        );
        let io_text = failure.source.to_string();
        assert_eq!(
            rendered.matches(&io_text).count(),
            1,
            "the I/O error is named once: {rendered}"
        );
    }

    #[test]
    fn a_state_without_files_issues_nothing_but_still_revokes() {
        let credentials = BoardCredentials::in_memory();
        let session = SessionId::from("sess-a");
        assert!(credentials.issue(&session, "delta-1", "/work").is_err());

        let token = credentials.tokens().mint(&session);
        credentials.withdraw_if_ended(&SessionEvent::SessionClosed {
            session_id: session.clone(),
            pane_token: None,
        });
        assert_eq!(credentials.tokens().session_of(&token), None);
    }
}
