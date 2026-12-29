import { Button, Dialog } from '@delta/ui-kit';
import type { LaunchTrustResponse } from '@delta/wire-gen';
import { AgentConfigChanges } from './AgentConfigChanges';
import { useLaunchTrustStore } from './launchTrustStore';

/** The sentences saying why this launch is being asked about. */
function reasons(check: LaunchTrustResponse): string[] {
  const lines: string[] = [];
  if (check.repository_untrusted) {
    lines.push(
      'This repository has not been trusted in Claude Code yet. Launching will trust it, so its agent configuration (hooks, MCP servers, CLAUDE.md) takes effect here and in later sessions.',
    );
  }
  if (check.agent_config_changes.length > 0) {
    lines.push(
      'This branch changes agent configuration compared with the repository you trust. Review the changes below before Claude Code runs with them.',
    );
  }
  return lines;
}

/**
 * The launch-trust confirmation: shown before a new worktree session launches
 * when the server says Claude Code's trust should not be pre-accepted without
 * asking — the repository is not trusted yet, and/or the branch changes agent
 * configuration. It names the repository when the launch is from GitHub (the
 * PR tab mixes pull requests of several repositories), says why, lists every
 * changed path, and shows each one's unified diff (monospace, scrolling within
 * the dialog). *Launch and trust*
 * sends the session bound to the commit shown; *Cancel* (or Esc) sends
 * nothing.
 *
 * Mounted once for the whole app; the question comes from
 * {@link useLaunchTrustStore}.
 */
export function LaunchTrustDialog() {
  const pending = useLaunchTrustStore((state) => state.pending);
  const answer = useLaunchTrustStore((state) => state.answer);
  const check = pending?.check ?? null;
  const repository = pending?.repository ?? null;

  return (
    <Dialog
      open={check !== null}
      onClose={() => answer(false)}
      title="Trust this launch?"
      className="max-w-3xl"
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => answer(false)}
            data-testid="launch-trust-cancel"
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => answer(true)}
            data-testid="launch-trust-accept"
          >
            Launch and trust
          </Button>
        </>
      }
    >
      {check !== null && (
        <div className="flex flex-col gap-3" data-testid="launch-trust-dialog">
          {repository !== null && (
            <p
              className="text-secondary text-fg"
              data-testid="launch-trust-repository"
            >
              Repository{' '}
              <span className="font-mono font-medium">{repository}</span>
            </p>
          )}
          {reasons(check).map((line) => (
            <p key={line} className="text-secondary text-fg">
              {line}
            </p>
          ))}
          {check.agent_config_changes.length > 0 && (
            <AgentConfigChanges changes={check.agent_config_changes} />
          )}
          {check.commit !== null && (
            <p className="text-caption text-fg-subtle">
              Commit <span className="font-mono">{check.commit}</span>. If the
              branch moves before the worktree is built, the launch stops
              instead of trusting what you have not seen; retry it to review
              the new content.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
