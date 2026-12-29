//! Request body for `POST /api/launch-trust`.

use delta_model::AgentProvider;
use delta_usecase::WorktreeStartPoint;
use serde::Deserialize;
use ts_rs::TS;

use crate::agent_provider::WireAgentProvider;
use crate::rest::launch_trust_subject::LaunchTrustSubject;
use crate::rest::launch_trust_subject_error::LaunchTrustSubjectError;
use crate::rest::repository_ref::WireRepositoryRef;
use crate::rest::worktree_start_point::WireWorktreeStartPoint;

/// Request body for `POST /api/launch-trust`: the new-session launch about to
/// be sent — the selected directory or the repository to start from, where
/// its worktree's branch starts, and the provider — so the server can say
/// whether it needs the user's confirmation first.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(rename = "LaunchTrustRequest")]
pub struct WireLaunchTrustRequest {
    /// The directory the user selected (a git repository). Exactly one of
    /// this and `repository` is required, as on the send.
    #[serde(default)]
    #[ts(optional)]
    pub workdir: Option<String>,
    /// The GitHub repository the session will start from, in a worktree of
    /// Delta's own clone of it (which may not exist yet), in place of
    /// `workdir`, exactly as the send's `repository`.
    #[serde(default)]
    #[ts(optional)]
    pub repository: Option<WireRepositoryRef>,
    /// Where the worktree's branch starts from, exactly as the send's
    /// `worktree.start_point` will carry it.
    pub start_point: WireWorktreeStartPoint,
    /// The provider the session will launch on. Omitted means Claude, as on
    /// the send itself.
    #[serde(default)]
    #[ts(optional)]
    pub provider: Option<WireAgentProvider>,
}

impl WireLaunchTrustRequest {
    /// What the request asks about, the domain start point and the provider
    /// (an omitted provider is Claude).
    pub fn into_parts(
        self,
    ) -> Result<(LaunchTrustSubject, WorktreeStartPoint, AgentProvider), LaunchTrustSubjectError>
    {
        let workdir = self.workdir.filter(|dir| !dir.trim().is_empty());
        let subject = match (workdir, self.repository) {
            (Some(workdir), None) => LaunchTrustSubject::Workdir(workdir),
            (None, Some(repository)) => LaunchTrustSubject::Repository(repository.into()),
            _ => return Err(LaunchTrustSubjectError),
        };
        Ok((
            subject,
            self.start_point.into(),
            self.provider
                .map_or(AgentProvider::Claude, AgentProvider::from),
        ))
    }
}

#[cfg(test)]
mod tests {
    use delta_usecase::RepositoryRef;

    use super::*;

    #[test]
    fn an_omitted_provider_is_claude() {
        let request: WireLaunchTrustRequest = serde_json::from_str(
            r#"{ "workdir": "/r", "start_point": { "kind": "remote_branch", "name": "x" } }"#,
        )
        .unwrap();
        assert_eq!(
            request.into_parts(),
            Ok((
                LaunchTrustSubject::Workdir("/r".to_owned()),
                WorktreeStartPoint::RemoteBranch("x".to_owned()),
                AgentProvider::Claude
            ))
        );
    }

    /// A repository in place of a workdir asks about Delta's clone of it.
    #[test]
    fn a_repository_is_the_subject_in_place_of_a_workdir() {
        let request: WireLaunchTrustRequest = serde_json::from_str(
            r#"{ "repository": { "owner": "x7c1", "name": "delta" }, "start_point": { "kind": "head" } }"#,
        )
        .unwrap();
        let (subject, start_point, _) = request.into_parts().unwrap();
        assert_eq!(
            subject,
            LaunchTrustSubject::Repository(RepositoryRef {
                owner: "x7c1".to_owned(),
                name: "delta".to_owned(),
            })
        );
        assert_eq!(start_point, WorktreeStartPoint::Head);
    }

    /// Exactly one of the two: both, or neither, is refused.
    #[test]
    fn neither_or_both_subjects_are_refused() {
        for body in [
            r#"{ "start_point": { "kind": "head" } }"#,
            r#"{ "workdir": "/r", "repository": { "owner": "x7c1", "name": "delta" }, "start_point": { "kind": "head" } }"#,
        ] {
            let request: WireLaunchTrustRequest = serde_json::from_str(body).unwrap();
            assert_eq!(request.into_parts(), Err(LaunchTrustSubjectError), "{body}");
        }
    }
}
