//! Request body for `POST /api/sends`.

use delta_model::{AgentProvider, MessageUuid, ThreadId};
use delta_usecase::SendTarget;
use serde::Deserialize;
use ts_rs::TS;

use crate::agent_provider::WireAgentProvider;
use crate::rest::repository_ref::WireRepositoryRef;
use crate::rest::send_target_error::SendTargetError;
use crate::rest::worktree_spec::WireWorktreeSpec;
use crate::rest::worktree_start_point::WireWorktreeStartPoint;

/// Request body for `POST /api/sends`.
///
/// A send either continues an existing session — by naming the `thread_id` it
/// is attributed to (the session is derived from that thread) — or starts a new
/// session, by setting `new_session: true` and omitting `thread_id`. The session
/// is determined entirely by the request; there is no implicit "current"
/// session.
///
/// This is the only REST body that flows inward, so it is the wire twin of the
/// domain [`SendTarget`]: it carries the deserialization concerns (field
/// defaults, plain `String`/`i64` ids) and resolves into the domain target via
/// [`into_target`](Self::into_target). All fields except `text` are optional in
/// the TypeScript export, matching what serde accepts.
#[derive(Debug, Deserialize, TS)]
#[ts(rename = "CreateSendRequest")]
pub struct WireCreateSendRequest {
    /// The thread to send into (typically a session's `main`). When
    /// `semantic_parent_uuid` is set this is the parent thread the new branch is
    /// created off. Omitted (with `new_session: true`) to start a fresh session.
    #[serde(default)]
    #[ts(optional)]
    pub thread_id: Option<i64>,
    /// Start a fresh session and land this message on its `main` thread. Mutually
    /// exclusive with `thread_id`.
    #[serde(default)]
    #[ts(optional, as = "Option<_>")]
    pub new_session: bool,
    /// When present, this is a branch send: the Interactor creates an unnamed
    /// child thread off this message and attributes the send to it. Only valid
    /// together with `thread_id`.
    #[serde(default)]
    #[ts(optional)]
    pub semantic_parent_uuid: Option<String>,
    /// The text to send into the session.
    pub text: String,
    /// An optional quote to inject as `additionalContext` on the matched turn.
    /// Ignored for a `new_session` send (a brand-new session has no earlier
    /// passage to anchor): it is echoed in the synthetic response but dropped
    /// before the first prompt, so the persisted row carries no quote.
    #[serde(default)]
    #[ts(optional)]
    pub locator_quote: Option<String>,
    /// The working directory a fresh session should start in — with a
    /// `worktree`, the repository the worktree branches off. With
    /// `new_session: true` exactly one of this and `repository` is required
    /// (both, or neither, is a `400`); for a thread send the session already
    /// has a fixed cwd, so this is ignored. Optional in the schema only
    /// because those sends leave it out. The path is validated (it must be an
    /// existing directory) before the session launches.
    #[serde(default)]
    #[ts(optional)]
    pub workdir: Option<String>,
    /// The GitHub repository a fresh session should start in, in place of a
    /// `workdir`: the session starts in a worktree of Delta's own clone of it,
    /// in Delta's home, which Delta makes first when it is not there (the
    /// session is `preparing` meanwhile). With it, `worktree` may be omitted:
    /// it defaults to a worktree off the clone's `HEAD`, its default branch.
    /// Only meaningful with `new_session: true`.
    #[serde(default)]
    #[ts(optional)]
    pub repository: Option<WireRepositoryRef>,
    /// The ids of registered launch options to apply to a fresh session's
    /// `claude` launch, in the order the user selected them. Only meaningful
    /// with `new_session: true`; for a thread send the session is already
    /// running, so this is ignored. When omitted (or empty) a session starts
    /// with no extra launch flags. Each id is resolved to its registered flag
    /// record at spawn and contributes argv entries.
    #[serde(default)]
    #[ts(optional)]
    pub launch_option_ids: Option<Vec<i64>>,
    /// An opt-in request to start a fresh session inside a git worktree of the
    /// selected `workdir`. Only meaningful with `new_session: true` and a
    /// `workdir` that is a git repository; for a thread send it is ignored.
    /// When omitted, the session starts directly in the selected directory.
    #[serde(default)]
    #[ts(optional)]
    pub worktree: Option<WireWorktreeSpec>,
    /// Which AI-agent backend a fresh session should launch on. Only meaningful
    /// with `new_session: true`; for a thread send the session is already
    /// running on its provider, so this is ignored. When omitted, a new session
    /// defaults to Claude — reproducing the historical behavior byte-for-byte —
    /// so an existing client that never sets it is unaffected. `"codex"` starts
    /// a terminal-less Codex session over `codex app-server`.
    #[serde(default)]
    #[ts(optional)]
    pub provider: Option<WireAgentProvider>,
    /// The GitHub pull request a fresh session is being opened from — the
    /// number the user picked on the new-session screen's PR tab. Only
    /// meaningful with `new_session: true`; for a thread send the session's
    /// origin is already fixed, so this is ignored exactly like `workdir`. When
    /// omitted, the session records no PR origin. It is stored as a spawn-time
    /// snapshot and rendered on the session card; a non-positive number is a
    /// shape error (`400`), because no such pull request can exist.
    #[serde(default)]
    #[ts(optional)]
    pub pull_request_number: Option<i64>,
    /// Whether the user confirmed trusting `repository`, after
    /// `POST /api/launch-trust` reported it untrusted. With it, Delta records
    /// the trust for the path its clone takes before cloning; without it, a
    /// repository Claude Code does not trust is refused (`409`,
    /// `repository_needs_trust`). Only meaningful with `repository`.
    #[serde(default)]
    #[ts(optional, as = "Option<_>")]
    pub repository_trust_confirmed: bool,
}

impl WireCreateSendRequest {
    /// Resolve the request into a [`SendTarget`], or report a shape conflict.
    pub fn into_target(self) -> Result<(SendTarget, String, Option<String>), SendTargetError> {
        let target = match (self.thread_id, self.new_session) {
            (Some(_), true) => return Err(SendTargetError::Conflicting),
            (None, false) => return Err(SendTargetError::Unspecified),
            (Some(thread_id), false) => SendTarget::Thread {
                thread_id: ThreadId(thread_id),
                branch_from: self.semantic_parent_uuid.map(MessageUuid::from),
            },
            (None, true) => {
                if self.semantic_parent_uuid.is_some() {
                    return Err(SendTargetError::BranchOnNewSession);
                }
                // Pull requests are numbered from 1, so a zero or negative
                // number is a malformed request rather than "no PR" — reject it
                // instead of persisting a snapshot nothing can ever link to.
                if self.pull_request_number.is_some_and(|number| number <= 0) {
                    return Err(SendTargetError::NonPositivePullRequestNumber);
                }
                let launch_option_ids = self.launch_option_ids.unwrap_or_default();
                // Omitted provider defaults to Claude, keeping the existing
                // new-session behavior byte-identical.
                let provider = self
                    .provider
                    .map(Into::into)
                    .unwrap_or(AgentProvider::Claude);
                let workdir = self.workdir.filter(|dir| !dir.trim().is_empty());
                // Refused here, before the request reaches the session layer,
                // so no row is written and nothing launches.
                match (workdir, self.repository) {
                    (Some(_), Some(_)) => return Err(SendTargetError::WorkdirAndRepository),
                    (None, None) => return Err(SendTargetError::WorkdirRequired),
                    (Some(workdir), None) => SendTarget::NewSession {
                        workdir,
                        launch_option_ids,
                        worktree: self.worktree.map(Into::into),
                        provider,
                        pull_request_number: self.pull_request_number,
                    },
                    (None, Some(repository)) => SendTarget::NewSessionFromRepository {
                        repository: repository.into(),
                        launch_option_ids,
                        // A session in a repository always works in a worktree
                        // of the clone; off its `HEAD`, the default branch, when
                        // the request names no start point.
                        worktree: self
                            .worktree
                            .unwrap_or(WireWorktreeSpec {
                                start_point: WireWorktreeStartPoint::Head,
                                confirmed_commit: None,
                            })
                            .into(),
                        provider,
                        pull_request_number: self.pull_request_number,
                        trust_confirmed: self.repository_trust_confirmed,
                    },
                }
            }
        };
        Ok((target, self.text, self.locator_quote))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A plain `thread_id` (no branch, no new session) resolves to a `Thread`
    /// target whose session is derived from that thread downstream.
    #[test]
    fn thread_id_resolves_to_a_plain_thread_target() {
        let req = WireCreateSendRequest {
            thread_id: Some(7),
            new_session: false,
            semantic_parent_uuid: None,
            text: "hi".into(),
            locator_quote: Some("q".into()),
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, text, quote) = req.into_target().expect("a plain thread send is valid");
        assert!(
            matches!(
                target,
                SendTarget::Thread {
                    thread_id: ThreadId(7),
                    branch_from: None,
                }
            ),
            "a bare thread_id is a plain thread send"
        );
        assert_eq!(text, "hi");
        assert_eq!(quote.as_deref(), Some("q"));
    }

    /// A `thread_id` plus a `semantic_parent_uuid` resolves to a branch send:
    /// the same parent thread carrying the message to branch from.
    #[test]
    fn thread_id_with_semantic_parent_resolves_to_a_branch_target() {
        let req = WireCreateSendRequest {
            thread_id: Some(3),
            new_session: false,
            semantic_parent_uuid: Some("uuid-parent".into()),
            text: "branch".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a branch send is valid");
        match target {
            SendTarget::Thread {
                thread_id,
                branch_from,
            } => {
                assert_eq!(thread_id, ThreadId(3));
                assert_eq!(
                    branch_from,
                    Some(MessageUuid::from("uuid-parent")),
                    "the branch roots at the parent"
                );
            }
            other => panic!("a thread_id send must be a Thread target, got {other:?}"),
        }
    }

    /// `new_session: true` with no thread resolves to a `NewSession` target.
    #[test]
    fn new_session_without_thread_resolves_to_a_new_session_target() {
        let req = WireCreateSendRequest {
            thread_id: None,
            new_session: true,
            semantic_parent_uuid: None,
            text: "kick off".into(),
            locator_quote: None,
            workdir: Some("/projects/app".into()),
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(matches!(
            target,
            SendTarget::NewSession {
                launch_option_ids,
                ..
            } if launch_option_ids.is_empty()
        ));
    }

    /// A `new_session` send without a `workdir` (or with a blank one) is the
    /// `WorkdirRequired` case: a session always starts in a directory the user
    /// chose, so there is no fallback to launch in.
    #[test]
    fn new_session_without_a_workdir_is_rejected() {
        for workdir in [None, Some(String::new()), Some("  ".to_owned())] {
            let req = WireCreateSendRequest {
                thread_id: None,
                new_session: true,
                semantic_parent_uuid: None,
                text: "kick off".into(),
                locator_quote: None,
                workdir: workdir.clone(),
                repository: None,
                launch_option_ids: None,
                worktree: None,
                provider: None,
                pull_request_number: None,
                repository_trust_confirmed: false,
            };
            assert_eq!(
                req.into_target().unwrap_err(),
                SendTargetError::WorkdirRequired,
                "workdir {workdir:?} names no directory"
            );
        }
    }

    /// A `new_session` send carrying a `workdir` maps that directory onto the
    /// `NewSession` target, where it is later validated before launch.
    #[test]
    fn new_session_with_workdir_carries_the_directory() {
        let req = WireCreateSendRequest {
            thread_id: None,
            new_session: true,
            semantic_parent_uuid: None,
            text: "in a project".into(),
            locator_quote: None,
            workdir: Some("/projects/app".into()),
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(
            matches!(target, SendTarget::NewSession { workdir, .. } if workdir == "/projects/app"),
            "the workdir rides on the NewSession target"
        );
    }

    /// A `workdir` on a thread send is ignored: an existing thread's session
    /// already has a fixed cwd, so the request resolves to a plain `Thread`
    /// target with no working-directory override.
    #[test]
    fn workdir_is_ignored_for_a_thread_send() {
        let req = WireCreateSendRequest {
            thread_id: Some(5),
            new_session: false,
            semantic_parent_uuid: None,
            text: "hi".into(),
            locator_quote: None,
            workdir: Some("/ignored".into()),
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a plain thread send is valid");
        assert!(matches!(
            target,
            SendTarget::Thread {
                thread_id: ThreadId(5),
                branch_from: None,
            }
        ));
    }

    /// Naming neither a thread nor a new session is the `Unspecified` conflict
    /// (the API maps it to 400).
    #[test]
    fn neither_thread_nor_new_session_is_unspecified() {
        let req = WireCreateSendRequest {
            thread_id: None,
            new_session: false,
            semantic_parent_uuid: None,
            text: "no target".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        assert_eq!(req.into_target().unwrap_err(), SendTargetError::Unspecified);
    }

    /// Naming BOTH a thread and a new session is the `Conflicting` case: the two
    /// targets are mutually exclusive, so this is a 400 rather than a silent
    /// pick-one.
    #[test]
    fn thread_and_new_session_together_is_conflicting() {
        let req = WireCreateSendRequest {
            thread_id: Some(1),
            new_session: true,
            semantic_parent_uuid: None,
            text: "both".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        assert_eq!(req.into_target().unwrap_err(), SendTargetError::Conflicting);
    }

    /// A branch (`semantic_parent_uuid`) on a `new_session` send is the
    /// `BranchOnNewSession` case: a brand-new session has no message to branch
    /// from, so this is a 400, not a dropped parent.
    #[test]
    fn branch_on_a_new_session_is_rejected() {
        let req = WireCreateSendRequest {
            thread_id: None,
            new_session: true,
            semantic_parent_uuid: Some("uuid-parent".into()),
            text: "branch on new".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        assert_eq!(
            req.into_target().unwrap_err(),
            SendTargetError::BranchOnNewSession
        );
    }

    /// The JSON the frontend sends today (omitted optional fields) still
    /// deserializes: omitted fields default rather than erroring.
    #[test]
    fn omitted_optional_fields_default_on_deserialize() {
        let req: WireCreateSendRequest =
            serde_json::from_str(r#"{"thread_id":7,"text":"hi"}"#).unwrap();
        assert_eq!(req.thread_id, Some(7));
        assert!(!req.new_session);
        assert_eq!(req.semantic_parent_uuid, None);
        assert_eq!(req.locator_quote, None);
        assert_eq!(req.workdir, None);
        assert_eq!(req.launch_option_ids, None);

        let req: WireCreateSendRequest =
            serde_json::from_str(r#"{"new_session":true,"text":"go","workdir":"/p"}"#).unwrap();
        assert_eq!(req.thread_id, None);
        assert!(req.new_session);
        assert_eq!(req.workdir.as_deref(), Some("/p"));
    }

    /// A `new_session` send carrying `launch_option_ids` maps them onto the
    /// `NewSession` target in the order given, where they are resolved to argv
    /// flags before launch.
    #[test]
    fn new_session_with_launch_option_ids_carries_them_in_order() {
        let req = WireCreateSendRequest {
            thread_id: None,
            new_session: true,
            semantic_parent_uuid: None,
            text: "with options".into(),
            locator_quote: None,
            workdir: Some("/projects/app".into()),
            repository: None,
            launch_option_ids: Some(vec![3, 1, 2]),
            worktree: None,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(
            matches!(
                target,
                SendTarget::NewSession { ref launch_option_ids, .. }
                    if launch_option_ids == &[3, 1, 2]
            ),
            "the selected launch-option ids ride on the NewSession target in order"
        );
    }

    /// A `new_session` send carrying a `worktree` maps it onto the `NewSession`
    /// target, where it gates the worktree-at-launch path.
    #[test]
    fn new_session_with_worktree_carries_the_spec() {
        use delta_usecase::WorktreeStartPoint;

        let req: WireCreateSendRequest = serde_json::from_str(
            r#"{
                "new_session": true,
                "text": "in a worktree",
                "workdir": "/projects/app",
                "worktree": { "start_point": { "kind": "remote_branch", "name": "main" } }
            }"#,
        )
        .unwrap();
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        match target {
            SendTarget::NewSession { worktree, .. } => {
                let spec = worktree.expect("the worktree spec rides on the target");
                assert_eq!(
                    spec.start_point,
                    WorktreeStartPoint::RemoteBranch("main".to_owned()),
                );
            }
            other => panic!("a new_session send with a workdir is a NewSession, got {other:?}"),
        }
    }

    /// A `new_session` send with no `provider` defaults to Claude, so an
    /// existing client that never sets the field reproduces the historical
    /// behavior.
    #[test]
    fn new_session_defaults_to_claude_when_provider_is_omitted() {
        let req: WireCreateSendRequest =
            serde_json::from_str(r#"{"new_session":true,"text":"go","workdir":"/p"}"#).unwrap();
        assert_eq!(
            req.provider, None,
            "an omitted provider deserializes as None"
        );
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(
            matches!(target, SendTarget::NewSession { provider, .. } if provider == AgentProvider::Claude),
            "an omitted provider resolves to Claude on the target"
        );
    }

    /// A `new_session` send carrying `provider: "codex"` resolves to a Codex
    /// `NewSession` target, where composition dispatches it to the Codex path.
    #[test]
    fn new_session_with_codex_provider_carries_it() {
        let req: WireCreateSendRequest = serde_json::from_str(
            r#"{"new_session":true,"text":"go","workdir":"/p","provider":"codex"}"#,
        )
        .unwrap();
        assert_eq!(req.provider, Some(WireAgentProvider::Codex));
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(
            matches!(target, SendTarget::NewSession { provider, .. } if provider == AgentProvider::Codex),
            "the codex provider rides on the NewSession target"
        );
    }

    /// A `new_session` send carrying a `pull_request_number` maps it onto the
    /// `NewSession` target, where it is persisted as the session's spawn-time
    /// PR origin.
    #[test]
    fn new_session_with_a_pull_request_number_carries_it() {
        let req: WireCreateSendRequest = serde_json::from_str(
            r#"{"new_session":true,"text":"resume PR work","workdir":"/p","pull_request_number":138}"#,
        )
        .unwrap();
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(
            matches!(
                target,
                SendTarget::NewSession {
                    pull_request_number: Some(138),
                    ..
                }
            ),
            "the picked PR number rides on the NewSession target"
        );
    }

    /// A `new_session` send without the field records no PR origin: the target
    /// carries `None`, which the store writes as NULL.
    #[test]
    fn new_session_without_a_pull_request_number_carries_none() {
        let req: WireCreateSendRequest =
            serde_json::from_str(r#"{"new_session":true,"text":"go","workdir":"/p"}"#).unwrap();
        assert_eq!(req.pull_request_number, None);
        let (target, _, _) = req.into_target().expect("a new-session send is valid");
        assert!(matches!(
            target,
            SendTarget::NewSession {
                pull_request_number: None,
                ..
            }
        ));
    }

    /// A `pull_request_number` on a thread send is ignored: the session's origin
    /// was fixed when it was spawned, so the request resolves to a plain
    /// `Thread` target exactly as `workdir` does.
    #[test]
    fn pull_request_number_is_ignored_for_a_thread_send() {
        let req = WireCreateSendRequest {
            thread_id: Some(5),
            new_session: false,
            semantic_parent_uuid: None,
            text: "hi".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: None,
            provider: None,
            pull_request_number: Some(138),
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a plain thread send is valid");
        assert!(matches!(
            target,
            SendTarget::Thread {
                thread_id: ThreadId(5),
                branch_from: None,
            }
        ));
    }

    /// Pull requests are numbered from 1, so zero and negative numbers are shape
    /// errors (the API maps them to 400) rather than a silently dropped origin.
    #[test]
    fn a_non_positive_pull_request_number_is_rejected() {
        for number in [0, -1] {
            let req = WireCreateSendRequest {
                thread_id: None,
                new_session: true,
                semantic_parent_uuid: None,
                text: "go".into(),
                locator_quote: None,
                workdir: None,
                repository: None,
                launch_option_ids: None,
                worktree: None,
                provider: None,
                pull_request_number: Some(number),
                repository_trust_confirmed: false,
            };
            assert_eq!(
                req.into_target().unwrap_err(),
                SendTargetError::NonPositivePullRequestNumber,
                "pull request #{number} cannot exist"
            );
        }
    }

    /// A `worktree` on a thread send is dropped: an existing thread's session is
    /// already running, so the request resolves to a plain `Thread` target.
    #[test]
    fn worktree_is_ignored_for_a_thread_send() {
        let req = WireCreateSendRequest {
            thread_id: Some(5),
            new_session: false,
            semantic_parent_uuid: None,
            text: "hi".into(),
            locator_quote: None,
            workdir: None,
            repository: None,
            launch_option_ids: None,
            worktree: Some(WireWorktreeSpec {
                start_point: super::super::worktree_start_point::WireWorktreeStartPoint::Head,
                confirmed_commit: None,
            }),
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        };
        let (target, _, _) = req.into_target().expect("a plain thread send is valid");
        assert!(matches!(
            target,
            SendTarget::Thread {
                thread_id: ThreadId(5),
                branch_from: None,
            }
        ));
    }

    /// A new-session request naming `repository` and/or `workdir`.
    fn new_session_in(
        workdir: Option<&str>,
        repository: Option<(&str, &str)>,
        worktree: Option<WireWorktreeSpec>,
    ) -> WireCreateSendRequest {
        WireCreateSendRequest {
            thread_id: None,
            new_session: true,
            semantic_parent_uuid: None,
            text: "kick off".into(),
            locator_quote: None,
            workdir: workdir.map(str::to_owned),
            repository: repository.map(|(owner, name)| WireRepositoryRef {
                owner: owner.to_owned(),
                name: name.to_owned(),
            }),
            launch_option_ids: None,
            worktree,
            provider: None,
            pull_request_number: None,
            repository_trust_confirmed: false,
        }
    }

    /// `repository` in place of `workdir` starts a session in Delta's clone of
    /// it, in a worktree off its `HEAD` when the request names no start point.
    #[test]
    fn a_repository_resolves_to_a_new_session_from_it_off_its_head() {
        let (target, _, _) = new_session_in(None, Some(("x7c1", "delta")), None)
            .into_target()
            .expect("a repository start is valid");
        let SendTarget::NewSessionFromRepository {
            repository,
            worktree,
            provider,
            ..
        } = target
        else {
            panic!("got {target:?}");
        };
        assert_eq!(repository.slug(), "x7c1/delta");
        assert_eq!(
            worktree,
            delta_usecase::WorktreeSpec::new(delta_usecase::WorktreeStartPoint::Head)
        );
        assert_eq!(provider, AgentProvider::Claude);
    }

    /// A start point given with `repository` is kept, so a pull request can be
    /// started on its branch.
    #[test]
    fn a_repository_keeps_the_start_point_it_is_given() {
        let worktree = WireWorktreeSpec {
            start_point: WireWorktreeStartPoint::UseRemoteBranch {
                name: "feature".into(),
            },
            confirmed_commit: None,
        };
        let (target, _, _) = new_session_in(None, Some(("x7c1", "delta")), Some(worktree))
            .into_target()
            .expect("a repository start is valid");
        assert!(
            matches!(
                &target,
                SendTarget::NewSessionFromRepository { worktree, .. }
                    if worktree.start_point
                        == delta_usecase::WorktreeStartPoint::UseRemoteBranch("feature".into())
            ),
            "got {target:?}"
        );
    }

    /// Exactly one of `workdir` and `repository`: both, or neither, is a `400`.
    #[test]
    fn a_new_session_needs_exactly_one_of_workdir_and_repository() {
        assert_eq!(
            new_session_in(Some("/projects/app"), Some(("x7c1", "delta")), None)
                .into_target()
                .unwrap_err(),
            SendTargetError::WorkdirAndRepository
        );
        assert_eq!(
            new_session_in(None, None, None).into_target().unwrap_err(),
            SendTargetError::WorkdirRequired
        );
    }

    /// The user's confirmation of trusting the repository rides on the
    /// repository target; omitted, the send carries none.
    #[test]
    fn a_repository_send_carries_its_trust_confirmation() {
        for (body, confirmed) in [
            (
                r#"{"new_session":true,"text":"go","repository":{"owner":"x7c1","name":"delta"},"repository_trust_confirmed":true}"#,
                true,
            ),
            (
                r#"{"new_session":true,"text":"go","repository":{"owner":"x7c1","name":"delta"}}"#,
                false,
            ),
        ] {
            let req: WireCreateSendRequest = serde_json::from_str(body).unwrap();
            let (target, _, _) = req.into_target().expect("a repository start is valid");
            assert!(
                matches!(
                    target,
                    SendTarget::NewSessionFromRepository { trust_confirmed, .. }
                        if trust_confirmed == confirmed
                ),
                "{body}"
            );
        }
    }
}
