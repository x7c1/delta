//! In a worktree of one of Delta's own clones, a trusted repository's default
//! branch launches without asking whatever the clone's `HEAD` holds; another
//! branch is asked about only when it changes agent configuration of its own,
//! compared from its merge base with the default branch — the session waits
//! with the diff, launches on confirmation of that commit, and fails on a
//! refusal, keeping its sends.

use delta_model::{SessionId, SessionStatus};

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::{SessionEvent, WorktreeStartPoint};
use crate::{AgentSettingsConfirmation, Error};

const SETTINGS: &str = ".claude/settings.json";
const DIFF: &str = "@@ -1 +1 @@\n-{}\n+{\"hooks\":{}}";

/// A clone whose branch `feature` is at `feat1`, changing `.claude/` since it
/// left the default branch.
fn with_feature_changing_settings() -> RepositoryStart {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, _| {
        git.with_branch_commit("feature", "feat1", &[(SETTINGS, DIFF)])
    });
    start.make_clone();
    start
}

/// Start from `feature` and wait until the session reports what it waits for.
async fn start_feature(start: &mut RepositoryStart) -> (SessionId, AgentSettingsConfirmation) {
    let id = start
        .start_from(
            WorktreeStartPoint::RemoteBranch("feature".to_owned()),
            false,
        )
        .await
        .expect("a trusted repository's start is accepted");
    let confirmation = start
        .next_event(|event| match event {
            SessionEvent::AgentSettingsConfirmationRequired {
                session_id,
                confirmation,
            } if session_id == &id => Some(confirmation.clone()),
            _ => None,
        })
        .await;
    (id, confirmation)
}

#[tokio::test]
async fn the_default_branch_launches_without_asking_whatever_head_holds() {
    // `main` moved past the clone's `HEAD`, and changed `.claude/` on the way:
    // under the rule for a user's clone, that would ask.
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, _| {
        git.with_branch_commit("main", "main1", &[(SETTINGS, DIFF)])
    });
    start.make_clone();

    let id = start
        .start_from(WorktreeStartPoint::RemoteBranch("main".to_owned()), false)
        .await
        .unwrap();

    start.wait_until_pending(&id).await;
    let created = start.ix.git_worktree_fake().created.lock().unwrap().clone();
    assert!(start
        .ix
        .git_worktree_fake()
        .trusted
        .lock()
        .unwrap()
        .contains(&created[0].worktree_path));
}

#[tokio::test]
async fn a_branch_changing_agent_settings_waits_and_launches_on_confirmation() {
    let mut start = with_feature_changing_settings();

    let (id, confirmation) = start_feature(&mut start).await;

    assert_eq!(confirmation.branch, "feature");
    assert_eq!(confirmation.commit, "feat1");
    assert_eq!(confirmation.agent_config_changes.len(), 1);
    assert_eq!(confirmation.agent_config_changes[0].path, SETTINGS);
    assert_eq!(confirmation.agent_config_changes[0].diff, DIFF);
    // It waits, still starting, with nothing launched and the confirmation in
    // its state.
    assert_eq!(start.status(&id).await, SessionStatus::Spawning);
    assert_eq!(
        start
            .ix
            .listing_state_for(&id)
            .await
            .agent_settings_confirmation,
        Some(confirmation.clone())
    );
    assert!(start.ix.tmux_fake().created.lock().unwrap().is_empty());
    assert!(!start.ix.pending_session_ids().await.contains(&id));

    let err = start
        .ix
        .confirm_agent_settings(&id, "someother")
        .await
        .expect_err("a confirmation of another commit is refused");
    assert!(matches!(err, Error::AgentSettingsNotAwaited(_)), "{err:?}");

    start.ix.confirm_agent_settings(&id, "feat1").await.unwrap();

    start.wait_until_pending(&id).await;
    let git = start.ix.git_worktree_fake();
    let created = git.created.lock().unwrap().clone();
    assert_eq!(created.len(), 1, "the worktree is built once");
    assert!(git
        .trusted
        .lock()
        .unwrap()
        .contains(&created[0].worktree_path));
    assert_eq!(
        start
            .ix
            .listing_state_for(&id)
            .await
            .agent_settings_confirmation,
        None
    );
}

#[tokio::test]
async fn a_refusal_fails_the_session_keeping_its_sends() {
    let mut start = with_feature_changing_settings();
    let (id, _) = start_feature(&mut start).await;

    let events = start.ix.refuse_agent_settings(&id).await.unwrap();

    assert!(
        matches!(
            events.as_slice(),
            [SessionEvent::SpawnFailed { session_id, reason: Some(reason), cancelled: false, .. }]
                if session_id == &id && reason.contains("refused") && reason.contains("feature")
        ),
        "got {events:?}"
    );
    assert_eq!(start.status(&id).await, SessionStatus::Failed);
    let sends = start.ix.store().open_sends(&id).await.unwrap();
    assert_eq!(sends.len(), 1, "the send is kept");
    assert_eq!(sends[0].text, "hello");
    assert!(start.ix.tmux_fake().created.lock().unwrap().is_empty());

    let err = start
        .ix
        .refuse_agent_settings(&id)
        .await
        .expect_err("nothing is awaited any more");
    assert!(matches!(err, Error::AgentSettingsNotAwaited(_)), "{err:?}");
}

#[tokio::test]
async fn a_branch_whose_own_changes_touch_no_agent_settings_launches() {
    // Against the clone's `HEAD`, `feature` differs in `.claude/` (the default
    // branch changed it since); since its merge base, it changes code alone.
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, _| {
        git.with_branch_commit("feature", "feat2", &[(SETTINGS, DIFF)])
            .with_merge_base("feat2", "base0", &[("src/lib.rs", "@@ -1 +1 @@")])
    });
    start.make_clone();

    let id = start
        .start_from(
            WorktreeStartPoint::RemoteBranch("feature".to_owned()),
            false,
        )
        .await
        .unwrap();

    start.wait_until_pending(&id).await;
}

#[tokio::test]
async fn confirming_a_session_that_waits_for_nothing_is_refused() {
    let start = RepositoryStart::new(FakeGhCli::cloning());
    start.make_clone();
    let id = start.start("hello").await;
    start.wait_until_pending(&id).await;

    let err = start
        .ix
        .confirm_agent_settings(&id, "head0000")
        .await
        .expect_err("nothing is awaited");
    assert!(matches!(err, Error::AgentSettingsNotAwaited(_)), "{err:?}");
    let err = start
        .ix
        .refuse_agent_settings(&SessionId::from("no-such-session"))
        .await
        .expect_err("no such session");
    assert!(matches!(err, Error::SessionNotFound(_)), "{err:?}");
}

#[tokio::test]
async fn closing_a_session_that_waits_cancels_its_launch() {
    let mut start = with_feature_changing_settings();
    let (id, _) = start_feature(&mut start).await;

    let events = start.ix.close_session(&id).await.unwrap();

    assert!(
        events.iter().any(|event| matches!(
            event,
            SessionEvent::SpawnFailed { session_id, cancelled: true, .. } if session_id == &id
        )),
        "got {events:?}"
    );
    assert!(start.ix.tmux_fake().created.lock().unwrap().is_empty());
    let err = start
        .ix
        .confirm_agent_settings(&id, "feat1")
        .await
        .expect_err("nothing is awaited once closed");
    assert!(matches!(err, Error::AgentSettingsNotAwaited(_)), "{err:?}");
}

#[tokio::test]
async fn a_branch_sharing_no_history_with_the_default_branch_is_compared_with_it() {
    // With no merge base, the branch is compared with the default branch's
    // tip (`main1`, past the clone's `HEAD`) rather than with nothing, so its
    // agent configuration is still asked about.
    let mut start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, _| {
        git.with_branch_commit("main", "main1", &[])
            .with_branch_commit("feature", "feat1", &[(SETTINGS, "against HEAD")])
            .with_merge_base("feat1", "main1", &[(SETTINGS, DIFF)])
            .with_unrelated_history("feat1")
    });
    start.make_clone();

    let (_, confirmation) = start_feature(&mut start).await;

    assert_eq!(confirmation.commit, "feat1");
    assert_eq!(confirmation.agent_config_changes.len(), 1);
    assert_eq!(confirmation.agent_config_changes[0].path, SETTINGS);
    assert_eq!(confirmation.agent_config_changes[0].diff, DIFF);
}
