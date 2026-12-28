//! Shared setup for the `list_repositories` tests.

use delta_model::{ContentBlock, Message, MessageUuid, Role, SessionId, ThreadId};

/// Build a minimal user-role message whose only purpose is to stamp a
/// session's `last_activity_at` to `created_at`. The other Message fields are
/// inert for the repository-tab tests.
pub(super) fn mk_msg(
    session_id: &SessionId,
    thread_id: ThreadId,
    uuid: &str,
    created_at: &str,
) -> Message {
    Message {
        uuid: MessageUuid::from(uuid),
        session_id: session_id.clone(),
        thread_id,
        role: Role::User,
        linear_parent_uuid: None,
        semantic_parent_uuid: None,
        prompt_id: None,
        seq: 0,
        content_text: Some("hi".into()),
        content: vec![ContentBlock::Text { text: "hi".into() }],
        created_at: Some(created_at.into()),
        model: None,
        git_branch: None,
        cwd: None,
        response_time_ms: None,
        provider_item_id: None,
    }
}

/// A path the lazy-GC stat will reliably succeed on — `/` exists on every
/// platform delta runs on, so a row pointing at it survives the filter.
pub(super) const EXISTING_DIR: &str = "/";
/// A second path that exists on every platform we run on — used when a test
/// needs two distinct existing paths.
pub(super) const EXISTING_DIR_2: &str = "/etc";
/// A third path that exists on every platform we run on.
pub(super) const EXISTING_DIR_3: &str = "/tmp";
/// A path that definitely does not exist, used to exercise the lazy-GC
/// filter.
pub(super) const MISSING_DIR: &str = "/no/such/delta/clone/path";

// Helper: register `subdir` as an empty git-style clone (a directory with a
// `.git` subdirectory) under `parent`, returning its canonical absolute path
// for assertions against the scan output (which canonicalises every entry).
pub(super) async fn make_git_child(parent: &std::path::Path, name: &str) -> String {
    let child = parent.join(name);
    std::fs::create_dir(&child).unwrap();
    std::fs::create_dir(child.join(".git")).unwrap();
    tokio::fs::canonicalize(&child)
        .await
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

// Helper: make `<home>/repos/<owner>/<repo>` a git-style clone in Delta's
// home, returning its canonical path like `make_git_child`.
pub(super) async fn make_delta_home_clone(
    home: &std::path::Path,
    owner: &str,
    repo: &str,
) -> String {
    let owner_dir = home.join("repos").join(owner);
    std::fs::create_dir_all(&owner_dir).unwrap();
    make_git_child(&owner_dir, repo).await
}
