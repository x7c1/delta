//! `delta-server board …` runs the agent's board command (`board_client`)
//! instead of the server.

use std::process::Command;

fn delta_server_board(args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_delta-server"))
        .arg("board")
        .args(args)
        .env_remove(board_client::CREDENTIALS_VAR)
        .output()
        .unwrap()
}

#[test]
fn board_help_prints_the_command_list() {
    let output = delta_server_board(&["help"]);
    assert_eq!(output.status.code(), Some(0));
    let stdout = String::from_utf8(output.stdout).unwrap();
    for command in [
        "list", "create", "show", "add-node", "set-node", "rm-node", "add-edge", "set-edge",
        "rm-edge", "apply", "help",
    ] {
        assert!(
            stdout
                .lines()
                .any(|line| line.starts_with(&format!("delta-board {command}"))),
            "{command} is listed: {stdout}"
        );
    }
}

#[test]
fn an_unknown_board_command_is_a_usage_error() {
    let output = delta_server_board(&["draw"]);
    assert_eq!(output.status.code(), Some(2));
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(
        stderr.starts_with("delta-board: unknown command: draw\n"),
        "{stderr}"
    );
}

#[test]
fn a_board_command_outside_a_session_exits_1() {
    let output = delta_server_board(&["list"]);
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(stderr.contains("only inside a delta session"), "{stderr}");
}
