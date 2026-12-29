import type { ApiClient } from '@delta/api-client';
import type { LaunchTrustRequest } from '@delta/wire-gen';
import { reportWarning } from '../../reporting/report';
import type { NewSessionLaunch } from '../../store/liveStore';
import { useLaunchTrustStore } from './launchTrustStore';

/**
 * What to do with a new-session launch once the launch-trust check has run:
 * send it, or send nothing because the user cancelled.
 *
 * A launch that goes ahead carries what the user confirmed, when they were
 * asked: for a worktree of a chosen `workdir`, the commit shown
 * (`confirmedCommit`); for a `repository` launch, that they trust the
 * repository (`repositoryTrustConfirmed`, set only when they confirmed it).
 */
export type LaunchTrustDecision =
  | {
      proceed: true;
      confirmedCommit: string | null;
      repositoryTrustConfirmed?: true;
    }
  | { proceed: false };

/**
 * Ask the server whether `launch` needs the user's confirmation before Claude
 * Code's trust is pre-accepted for its worktree, and when it does, ask the
 * user in the launch-trust dialog.
 *
 * Two launches are checked, the two Delta pre-accepts trust for:
 *
 * - a launch with a worktree of a chosen `workdir`, which may need the
 *   repository trusted and the branch's agent configuration reviewed, bound to
 *   the commit shown;
 * - a launch from a `repository`, whose clone may not exist yet: only whether
 *   the repository is trusted is asked (what another branch changes is asked
 *   by the session itself, once its worktree exists), and a confirmation is
 *   sent as `repository_trust_confirmed`.
 *
 * A launch in a plain `workdir` is not checked: Delta pre-accepts nothing for
 * it. When the check itself fails the failure is reported and the launch
 * goes ahead unconfirmed — the server then refuses to pre-accept anything that
 * needed a confirmation, and the launch fails with a reason the user can see,
 * which is better than a send that silently never happens.
 */
export async function confirmLaunchTrust(
  client: ApiClient,
  launch: NewSessionLaunch,
): Promise<LaunchTrustDecision> {
  const request = launchTrustRequest(launch);
  if (request === null) {
    return { proceed: true, confirmedCommit: null };
  }
  let check;
  try {
    check = await client.checkLaunchTrust(request);
  } catch (error) {
    reportWarning('launch-trust.check', { caught: error });
    return { proceed: true, confirmedCommit: null };
  }
  if (!check.needs_confirmation) {
    return { proceed: true, confirmedCommit: null };
  }
  const accepted = await useLaunchTrustStore.getState().ask(check);
  if (!accepted) {
    return { proceed: false };
  }
  return launch.repository !== undefined
    ? { proceed: true, confirmedCommit: null, repositoryTrustConfirmed: true }
    : { proceed: true, confirmedCommit: check.commit };
}

/** The check to run for `launch`, or `null` when it needs none. */
function launchTrustRequest(launch: NewSessionLaunch): LaunchTrustRequest | null {
  const { worktree, provider } = launch;
  if (launch.repository !== undefined) {
    return {
      repository: launch.repository,
      // A repository launch without a worktree asks for the server's default,
      // a branch off the clone's default branch.
      start_point: worktree?.start_point ?? { kind: 'head' },
      provider,
    };
  }
  return worktree === null
    ? null
    : { workdir: launch.workdir, start_point: worktree.start_point, provider };
}
