import type { ApiClient } from '@delta/api-client';
import type { LaunchTrustRequest } from '@delta/wire-gen';
import { reportWarning } from '../../reporting/report';
import type { NewSessionLaunch } from '../../store/liveStore';
import { useLaunchTrustStore } from './launchTrustStore';

/**
 * What the user confirmed in the launch-trust dialog for one launch attempt,
 * which the send carries back: the commit shown for a worktree of a chosen
 * `workdir` (`worktree.confirmed_commit`), or that they trust the repository a
 * `repository` launch starts in (`repository_trust_confirmed`).
 */
export interface LaunchTrustConfirmation {
  confirmedCommit: string | null;
  repositoryTrustConfirmed: boolean;
}

/** A launch nobody was asked about: it carries no confirmation. */
export const NO_LAUNCH_TRUST_CONFIRMATION: LaunchTrustConfirmation = {
  confirmedCommit: null,
  repositoryTrustConfirmed: false,
};

/**
 * What to do with a new-session launch once the launch-trust check has run:
 * send it (carrying what the user confirmed, when they were asked), or send
 * nothing because the user cancelled.
 */
export type LaunchTrustDecision =
  | ({ proceed: true } & LaunchTrustConfirmation)
  | { proceed: false };

const PROCEED_UNCONFIRMED: LaunchTrustDecision = {
  proceed: true,
  ...NO_LAUNCH_TRUST_CONFIRMATION,
};

/**
 * The launch-trust check `launch` needs, or `null` when there is nothing to
 * ask about.
 *
 * - A worktree of a chosen `workdir` is checked on its start point: Delta
 *   pre-accepts trust for nothing else of a `workdir`.
 * - A `repository` launch is always checked, before its clone exists: only
 *   the repository is asked about there (the branch's own agent settings are
 *   asked by the session after the clone). With no `worktree` the server cuts
 *   one off the default branch, which is what the check is asked about.
 */
function trustRequestFor(launch: NewSessionLaunch): LaunchTrustRequest | null {
  const { worktree, provider } = launch;
  if (launch.repository !== undefined) {
    return {
      repository: launch.repository,
      start_point: worktree?.start_point ?? { kind: 'head' },
      provider,
    };
  }
  if (worktree === null) {
    return null;
  }
  return { workdir: launch.workdir, start_point: worktree.start_point, provider };
}

/**
 * The `owner/repo` the launch-trust confirmation names for `launch`: the
 * repository a `repository` start names, or the pull request's repository for
 * one started in a local clone; `null` for a directory picked from disk.
 */
function repositoryNamed(launch: NewSessionLaunch): string | null {
  const repository = launch.repository ?? launch.pullRequestRepository;
  return repository !== undefined
    ? `${repository.owner}/${repository.name}`
    : null;
}

/**
 * Ask the server whether `launch` needs the user's confirmation before Claude
 * Code's trust is pre-accepted for its worktree (or, for a `repository`
 * launch, recorded for the repository before it is cloned), and when it does,
 * ask the user in the launch-trust dialog.
 *
 * When the check itself fails the failure is reported and the launch goes
 * ahead unconfirmed — the server then refuses to pre-accept anything that
 * needed a confirmation (for a `repository` launch it refuses the send, which
 * leaves a failed chip), so the user sees a reason, which is better than a
 * send that silently never happens.
 */
export async function confirmLaunchTrust(
  client: ApiClient,
  launch: NewSessionLaunch,
): Promise<LaunchTrustDecision> {
  const request = trustRequestFor(launch);
  if (request === null) {
    return PROCEED_UNCONFIRMED;
  }
  let check;
  try {
    check = await client.checkLaunchTrust(request);
  } catch (error) {
    reportWarning('launch-trust.check', { caught: error });
    return PROCEED_UNCONFIRMED;
  }
  if (!check.needs_confirmation) {
    return PROCEED_UNCONFIRMED;
  }
  const accepted = await useLaunchTrustStore
    .getState()
    .ask(check, repositoryNamed(launch));
  if (!accepted) {
    return { proceed: false };
  }
  return launch.repository !== undefined
    ? { proceed: true, confirmedCommit: null, repositoryTrustConfirmed: true }
    : {
        proceed: true,
        confirmedCommit: check.commit,
        repositoryTrustConfirmed: false,
      };
}
