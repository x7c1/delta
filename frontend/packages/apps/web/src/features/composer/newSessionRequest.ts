import { PROVIDER_WIRE_DEFAULT, type SendRequest } from '@delta/wire-gen';
import type { NewSessionLaunch } from '../../store/liveStore';
import {
  type LaunchTrustConfirmation,
  NO_LAUNCH_TRUST_CONFIRMATION,
} from '../launch-trust/confirmLaunchTrust';

/**
 * The `POST /api/sends` body for a new-session launch — the single place the
 * new-session request shape is built, shared by the composer's Send and the
 * failed-spawn Retry so the two can never drift apart (they did — see
 * {@link NewSessionLaunch}).
 *
 * Where the session starts is always attached, as `workdir` or as
 * `repository` — the server refuses a new session with neither, or with both.
 * Every optional field is attached only when it carries meaning:
 * `launch_option_ids` is omitted when empty so the server applies no extra
 * flags, `worktree` and `pull_request_number` are omitted unless the session
 * actually has one, and `provider` is omitted when it equals
 * `PROVIDER_WIRE_DEFAULT` — the backend resolves an omitted `provider` to
 * exactly that, so omitting it keeps a send on the default provider
 * byte-for-byte identical to a pre-provider send.
 *
 * `confirmation` is what the user confirmed in the launch-trust dialog for
 * this very attempt (see `confirmLaunchTrust`): the commit shown, which rides
 * on the worktree request, or the repository's trust, sent as
 * `repository_trust_confirmed` beside the `repository`. The
 * {@link NewSessionLaunch} a failed spawn retains never carries either, so a
 * Retry asks again about what is there by then.
 */
export function newSessionSendBody(
  text: string,
  launch: NewSessionLaunch,
  confirmation: LaunchTrustConfirmation = NO_LAUNCH_TRUST_CONFIRMATION,
): SendRequest {
  const { launchOptionIds, provider, worktree, pullRequestNumber } = launch;
  const { confirmedCommit, repositoryTrustConfirmed } = confirmation;
  return {
    new_session: true,
    text,
    ...(launch.repository !== undefined
      ? {
          repository: launch.repository,
          ...(repositoryTrustConfirmed
            ? { repository_trust_confirmed: true }
            : {}),
        }
      : { workdir: launch.workdir }),
    ...(launchOptionIds.length > 0
      ? { launch_option_ids: launchOptionIds }
      : {}),
    ...(worktree
      ? {
          worktree:
            confirmedCommit !== null
              ? { ...worktree, confirmed_commit: confirmedCommit }
              : worktree,
        }
      : {}),
    ...(provider !== PROVIDER_WIRE_DEFAULT ? { provider } : {}),
    ...(pullRequestNumber !== null
      ? { pull_request_number: pullRequestNumber }
      : {}),
  };
}
