//! The board plugin: the Claude Code plugin directory that gives every Claude
//! session Delta launches the board skill and the `delta-board` command.
//!
//! Claude Code loads a directory given with `claude --plugin-dir <dir>` for
//! that session only (and again on `--resume`): its skills, and its `bin/`
//! on the session's `PATH`. The server writes the directory at start,
//! replacing whatever an earlier run left there:
//!
//! ```text
//! <dir>/
//!   .claude-plugin/plugin.json   {"name": "delta", …}: the skill is `delta:board`
//!   skills/board/SKILL.md        the board skill (`board_client::SKILL`)
//!   bin/delta-board              `exec '<this executable>' board "$@"` (0755)
//! ```
//!
//! `bin/delta-board` runs the executable of the server that wrote it with
//! `board`: `delta-server` dispatches that to the board command itself, and so
//! does the desktop binary in a desktop install.

use std::fs::{DirBuilder, OpenOptions};
use std::io::{ErrorKind, Write as _};
use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::Path;

use delta_bootstrap::shell_quote;

/// The plugin's name, which prefixes its skills (`delta:board`).
const PLUGIN_NAME: &str = "delta";

/// The name the board command goes by inside a session.
pub(crate) const BOARD_COMMAND: &str = "delta-board";

/// The mode of the plugin's directories: they sit in the owner-only settings
/// directory, and nobody else needs them.
const DIR_MODE: u32 = 0o700;

/// The mode of the plugin's plain files.
const FILE_MODE: u32 = 0o644;

/// The mode of `bin/delta-board`: executable, as Claude Code runs it from the
/// session's `PATH`.
const COMMAND_MODE: u32 = 0o755;

/// Write the board plugin to `dir`, replacing whatever is there, with a
/// `bin/delta-board` that runs `executable board …`.
///
/// A symlink at `dir` is removed, not followed: the plugin is always a
/// directory of Delta's own.
pub(crate) fn write_board_plugin(dir: &Path, executable: &Path) -> std::io::Result<()> {
    remove_existing(dir)?;
    let mut builder = DirBuilder::new();
    builder.recursive(true).mode(DIR_MODE);
    builder.create(dir.join(".claude-plugin"))?;
    builder.create(dir.join("skills").join("board"))?;
    builder.create(dir.join("bin"))?;

    write_new(
        &dir.join(".claude-plugin").join("plugin.json"),
        &plugin_manifest(),
        FILE_MODE,
    )?;
    write_new(
        &dir.join("skills").join("board").join("SKILL.md"),
        board_client::SKILL,
        FILE_MODE,
    )?;
    write_new(
        &dir.join("bin").join(BOARD_COMMAND),
        &command_script(executable),
        COMMAND_MODE,
    )
}

/// `.claude-plugin/plugin.json`.
fn plugin_manifest() -> String {
    let manifest = serde_json::json!({
        "name": PLUGIN_NAME,
        "description": "Delta's board skill and the delta-board command, \
                        for the boards of this delta session",
    });
    // A fixed object always serializes.
    serde_json::to_string_pretty(&manifest).expect("plugin manifest serializes")
}

/// `bin/delta-board`: hand every argument to `executable board`.
fn command_script(executable: &Path) -> String {
    format!(
        "#!/bin/sh\n# Written by delta: the board command of this delta session.\nexec {} board \"$@\"\n",
        shell_quote(&executable.to_string_lossy())
    )
}

/// Remove `path` — a directory tree, a file or a symlink — if anything is
/// there.
fn remove_existing(path: &Path) -> std::io::Result<()> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(err),
    };
    if meta.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

/// Create `path` (it must not exist yet) with `mode`, holding `contents`.
fn write_new(path: &Path, contents: &str, mode: u32) -> std::io::Result<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(mode)
        .open(path)?;
    file.write_all(contents.as_bytes())?;
    // `mode` is filtered by the umask; set it as given.
    file.set_permissions(std::fs::Permissions::from_mode(mode))?;
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn writes_the_manifest_the_skill_and_an_executable_command() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("settings").join("7878-board-plugin");
        let executable = Path::new("/opt/Delta's app/delta-desktop");

        write_board_plugin(&dir, executable).unwrap();

        let manifest: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join(".claude-plugin/plugin.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(manifest["name"], "delta");
        assert_eq!(
            std::fs::read_to_string(dir.join("skills/board/SKILL.md")).unwrap(),
            board_client::SKILL
        );
        let command = dir.join("bin/delta-board");
        assert_eq!(mode(&command), 0o755);
        let script = std::fs::read_to_string(&command).unwrap();
        assert!(script.starts_with("#!/bin/sh\n"), "{script}");
        assert!(
            script.contains(r#"exec '/opt/Delta'\''s app/delta-desktop' board "$@""#),
            "{script}"
        );
    }

    #[test]
    fn the_command_runs_the_executable_with_board_and_every_argument() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("plugin");
        // A stand-in for the server's executable that prints its arguments.
        let executable = root.path().join("fake server");
        std::fs::write(&executable, "#!/bin/sh\nprintf '%s|' \"$@\"\n").unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o755)).unwrap();

        write_board_plugin(&dir, &executable).unwrap();

        // Both scripts were written just now, while other tests spawn processes.
        let output = crate::test_support::run_fresh_executable(|| {
            let mut command = std::process::Command::new(dir.join("bin/delta-board"));
            command.args(["add-node", "a b.board.json", "--label", "it's"]);
            command
        })
        .unwrap();
        assert!(output.status.success(), "{output:?}");
        assert_eq!(
            String::from_utf8(output.stdout).unwrap(),
            "board|add-node|a b.board.json|--label|it's|"
        );
    }

    #[test]
    fn replaces_what_an_earlier_run_left() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("plugin");
        write_board_plugin(&dir, Path::new("/old/delta-server")).unwrap();
        std::fs::write(dir.join("bin/stray"), "left behind").unwrap();

        write_board_plugin(&dir, Path::new("/new/delta-server")).unwrap();

        assert!(!dir.join("bin/stray").exists());
        let script = std::fs::read_to_string(dir.join("bin/delta-board")).unwrap();
        assert!(script.contains("'/new/delta-server' board"), "{script}");
    }

    #[test]
    fn a_symlink_in_its_place_is_replaced_not_followed() {
        let root = tempfile::tempdir().unwrap();
        let elsewhere = root.path().join("elsewhere");
        std::fs::create_dir(&elsewhere).unwrap();
        std::fs::write(elsewhere.join("keep"), "the user's").unwrap();
        let dir = root.path().join("plugin");
        std::os::unix::fs::symlink(&elsewhere, &dir).unwrap();

        write_board_plugin(&dir, Path::new("/usr/bin/delta-server")).unwrap();

        assert!(elsewhere.join("keep").exists(), "the link's target is kept");
        assert!(!std::fs::symlink_metadata(&dir).unwrap().is_symlink());
        assert!(dir.join("bin/delta-board").exists());
    }
}
