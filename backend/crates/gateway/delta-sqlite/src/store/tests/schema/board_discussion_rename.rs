//! The forward migration of v24, which renames the comment tables' threads to
//! discussions: every row a database already keeps arrives with the same
//! values, a deleted discussion still takes its comments with it, and the
//! database is backed up first.

use delta_model::{BoardId, CommentAuthor, CommentBody, DiscussionId, SessionId};
use delta_usecase::NewComment;
use rusqlite::Connection;

use super::super::super::SqliteStore;
use super::downgrade::downgrade_sql;
use super::{backup_files, read_user_version};

/// What a v23 database keeps: `t-1` unread by the person and awaiting nothing,
/// `t-2` read and awaiting the agent, `t-3` resolved, `t-4` never read, on a
/// lane of another board. Comment 6 was the newest and is deleted, so its
/// `seq` must not be handed out again.
const V23_ROWS: &str = "\
INSERT INTO board_thread
  (id, board_id, target_kind, target_id, started_at, person_read_seq, resolved_at)
VALUES
  ('t-1', 'b-1', 'node',  'api', '2026-12-01T00:00:00Z', 1,    NULL),
  ('t-2', 'b-1', 'edge',  'e-1', '2026-12-02T00:00:00Z', 3,    NULL),
  ('t-3', 'b-1', 'group', 'vpc', '2026-12-03T00:00:00Z', 4,    '2026-12-05T00:00:00Z'),
  ('t-4', 'b-2', 'lane',  'ops', '2026-12-04T00:00:00Z', NULL, NULL);
INSERT INTO board_comment (seq, thread_id, author, session_id, body, written_at)
VALUES
  (1, 't-1', 'person', 'sess-a', 'Why?',            '2026-12-01T00:00:00Z'),
  (2, 't-1', 'agent',  'sess-b', 'Because\nof load', '2026-12-01T01:00:00Z'),
  (3, 't-2', 'person', 'sess-a', 'Sync or async?',  '2026-12-02T00:00:00Z'),
  (4, 't-3', 'agent',  'sess-a', 'One region?',     '2026-12-03T00:00:00Z'),
  (5, 't-4', 'agent',  'sess-c', 'Who owns this?',  '2026-12-04T00:00:00Z'),
  (6, 't-4', 'agent',  'sess-c', 'Never mind.',     '2026-12-04T01:00:00Z');
DELETE FROM board_comment WHERE seq = 6;";

/// Build a database file at v23 holding [`V23_ROWS`].
fn build_v23(path: &str) {
    drop(SqliteStore::open(path).unwrap());
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(&downgrade_sql(23)).unwrap();
    conn.execute_batch(V23_ROWS).unwrap();
    drop(conn);
    assert_eq!(read_user_version(path), 23);
}

/// Every row `sql` answers, each as its columns' debug text.
fn rows(conn: &Connection, sql: &str) -> Vec<Vec<String>> {
    let mut statement = conn.prepare(sql).unwrap();
    let columns = statement.column_count();
    let rows = statement
        .query_map([], |row| {
            (0..columns)
                .map(|column| Ok(format!("{:?}", row.get_ref(column)?)))
                .collect()
        })
        .unwrap();
    rows.collect::<Result<_, _>>().unwrap()
}

/// The names of the tables and indexes whose name holds `part`.
fn named(conn: &Connection, part: &str) -> Vec<Vec<String>> {
    rows(
        conn,
        &format!(
            "SELECT name FROM sqlite_schema
             WHERE name LIKE '%{part}%' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ),
    )
}

#[tokio::test]
async fn a_v23_database_keeps_every_discussion_and_comment_under_the_new_names() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("delta.db");
    let path_str = path.to_str().unwrap();
    build_v23(path_str);
    let (discussions, comments) = {
        let conn = Connection::open(path_str).unwrap();
        (
            rows(&conn, "SELECT * FROM board_thread ORDER BY id"),
            rows(&conn, "SELECT * FROM board_comment ORDER BY seq"),
        )
    };
    assert_eq!((discussions.len(), comments.len()), (4, 5));

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    {
        let conn = store.conn.lock().await;
        assert_eq!(
            rows(&conn, "SELECT * FROM board_discussion ORDER BY id"),
            discussions
        );
        assert_eq!(
            rows(&conn, "SELECT * FROM board_comment ORDER BY seq"),
            comments
        );
        assert_eq!(named(&conn, "board_thread"), Vec::<Vec<String>>::new());
        assert_eq!(named(&conn, "comment_thread"), Vec::<Vec<String>>::new());
        assert_eq!(named(&conn, "ix_board_discussion_board").len(), 1);
        assert_eq!(named(&conn, "ix_board_comment_discussion").len(), 1);
        assert!(rows(&conn, "PRAGMA foreign_key_check").is_empty());
        let integrity: String = conn
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
    }

    // Read through the normal path: who wrote last, unread and resolved.
    let mut listed = store.discussions(&BoardId::from("b-1")).await.unwrap();
    listed.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    let states: Vec<(&str, bool, bool, bool)> = listed
        .iter()
        .map(|discussion| {
            (
                discussion.id.as_str(),
                discussion.unread_by_person,
                discussion.awaits_reply(),
                discussion.resolved,
            )
        })
        .collect();
    assert_eq!(
        states,
        vec![
            ("t-1", true, false, false),
            ("t-2", false, true, false),
            ("t-3", false, false, true),
        ]
    );

    // A comment written from here on takes a `seq` never handed out before.
    assert!(store
        .add_comment(
            &BoardId::from("b-1"),
            &DiscussionId::from("t-2"),
            NewComment {
                author: CommentAuthor::Agent,
                session_id: &SessionId::from("sess-a"),
                body: &CommentBody::parse("Async.".to_owned()).unwrap(),
            },
        )
        .await
        .unwrap());

    // Deleting a discussion still deletes its comments, and only those.
    let conn = store.conn.lock().await;
    conn.execute("DELETE FROM board_discussion WHERE id = 't-1'", [])
        .unwrap();
    let left: Vec<(i64, String)> = conn
        .prepare("SELECT seq, discussion_id FROM board_comment ORDER BY seq")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        left,
        [(3, "t-2"), (4, "t-3"), (5, "t-4"), (7, "t-2")]
            .map(|(seq, discussion)| (seq, discussion.to_owned()))
    );
}

#[test]
fn the_database_is_backed_up_as_it_was_before_the_rename() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("delta.db");
    let path_str = path.to_str().unwrap();
    build_v23(path_str);

    drop(SqliteStore::open(path_str).unwrap());

    assert_eq!(backup_files(dir.path()), ["delta.db.bak-v23"]);
    let backup = format!("{path_str}.bak-v23");
    assert_eq!(read_user_version(&backup), 23);
    let conn = Connection::open(&backup).unwrap();
    assert_eq!(rows(&conn, "SELECT id FROM board_thread").len(), 4);
    assert_eq!(rows(&conn, "SELECT thread_id FROM board_comment").len(), 5);
}
