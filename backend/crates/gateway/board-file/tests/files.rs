//! `read` and `write`: the board file on disk.

use std::fs;

use board_file::{read, read_with_text, write, ParseError, ReadError, WriteError, MAX_FILE_BYTES};
use delta_model::{Board, BoardOp, IdMint};

struct Counter(u32);

impl IdMint for Counter {
    fn fresh_token(&mut self) -> String {
        self.0 += 1;
        self.0.to_string()
    }
}

fn board() -> Board {
    let ops = [
        BoardOp::AddNode {
            id: Some("customer".into()),
            label: "顧客".to_owned(),
            note: Some("書店で\n買い物をする人".to_owned()),
            lane: None,
            group: None,
        },
        BoardOp::AddNode {
            id: None,
            label: "注文".to_owned(),
            note: None,
            lane: None,
            group: None,
        },
        BoardOp::AddEdge {
            id: None,
            from: "customer".into(),
            to: "n-1".into(),
            label: None,
        },
    ];
    let empty = Board::new("b-1".into(), "Shop".to_owned()).unwrap();
    empty.apply(&ops, &mut Counter(0)).unwrap().0
}

#[test]
fn write_then_read_round_trips() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("shop.board.json");
    let board = board();

    let written = write(&path, &board).unwrap();
    assert_eq!(read(&path).unwrap(), board);
    assert_eq!(written, board_file::render(&board));
    assert_eq!(fs::read_to_string(&path).unwrap(), written);

    // Overwriting leaves only the target behind, no temporary file.
    let (changed, _) = board
        .apply(&[BoardOp::RemoveNode { id: "n-1".into() }], &mut Counter(0))
        .unwrap();
    write(&path, &changed).unwrap();
    assert_eq!(read(&path).unwrap(), changed);
    let names: Vec<_> = fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(names, vec!["shop.board.json"]);
}

#[test]
fn read_with_text_answers_the_text_as_it_is_on_disk() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("shop.board.json");
    // Not the rendered layout: the text comes back as written, not re-rendered.
    let text = r#"{"delta-board": 1, "id": "b-1", "title": "Shop", "nodes": [], "edges": []}"#;
    fs::write(&path, text).unwrap();

    let (board, read_text) = read_with_text(&path).unwrap();
    assert_eq!(board, read(&path).unwrap());
    assert_eq!(read_text, text);
}

#[cfg(unix)]
#[test]
fn write_keeps_the_permissions_of_the_file_it_replaces() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("b.json");
    write(&path, &board()).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o644
    );

    fs::set_permissions(&path, fs::Permissions::from_mode(0o664)).unwrap();
    write(&path, &board()).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o664
    );
}

#[cfg(unix)]
#[test]
fn write_refuses_a_symbolic_link_and_leaves_its_target_alone() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside.txt");
    fs::write(&outside, "keep me").unwrap();
    let link = dir.path().join("board.json");
    std::os::unix::fs::symlink(&outside, &link).unwrap();

    let err = write(&link, &board()).unwrap_err();
    assert!(matches!(err, WriteError::SymbolicLink { .. }), "{err:?}");
    assert_eq!(fs::read_to_string(&outside).unwrap(), "keep me");
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
}

#[test]
fn write_into_a_missing_directory_is_an_io_error() {
    let dir = tempfile::tempdir().unwrap();
    let err = write(dir.path().join("missing/b.json"), &board()).unwrap_err();
    assert!(matches!(err, WriteError::Io { .. }), "{err:?}");
}

#[test]
fn read_refuses_a_file_over_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("big.json");
    let file = fs::File::create(&path).unwrap();
    file.set_len(MAX_FILE_BYTES + 1).unwrap();

    match read(&path).unwrap_err() {
        ReadError::TooLarge { size, limit, .. } => {
            assert_eq!((size, limit), (MAX_FILE_BYTES + 1, MAX_FILE_BYTES));
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn read_reports_a_missing_file_non_utf8_text_and_a_bad_board() {
    let dir = tempfile::tempdir().unwrap();

    let err = read(dir.path().join("none.json")).unwrap_err();
    assert!(matches!(err, ReadError::Io { .. }), "{err:?}");

    let path = dir.path().join("latin1.json");
    fs::write(&path, b"{\"title\": \"caf\xe9\"}").unwrap();
    let err = read(&path).unwrap_err();
    assert!(matches!(err, ReadError::NotUtf8 { .. }), "{err:?}");

    let path = dir.path().join("old.json");
    fs::write(&path, "{\"id\": \"b\"}").unwrap();
    let err = read(&path).unwrap_err();
    assert!(
        matches!(
            err,
            ReadError::Parse {
                source: ParseError::MissingVersion,
                ..
            }
        ),
        "{err:?}"
    );
}
