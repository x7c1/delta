import {
  ApiError,
  useConfirmAgentSettingsMutation,
  useRefuseAgentSettingsMutation,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import { Badge, Button } from '@delta/ui-kit';
import type { AgentSettingsConfirmation as PendingAgentSettings } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';

interface AgentSettingsConfirmationProps {
  sessionId: SessionId;
  /** The session row's `agent_settings_confirmation`. */
  confirmation: PendingAgentSettings;
}

/** What to say when confirming or refusing failed. */
function failureMessage(error: Error): string {
  if (error instanceof ApiError && error.code === 'agent_settings_not_awaited') {
    return 'This session is no longer waiting for this answer — the branch may have moved. Its state updates shortly.';
  }
  return 'Could not send the answer. Try again.';
}

/**
 * A starting session that waits for the user to confirm the agent settings its
 * branch changes: it works in a worktree of one of Delta's own clones, on a
 * branch whose agent configuration (`.claude/`, `.mcp.json`, `CLAUDE.md`)
 * differs from the default branch's. It shows the branch, every changed path
 * with its diff, and the commit; **Start** launches the agent bound to that
 * commit (`POST /api/sessions/{id}/agent-settings/confirm`), **Don't start**
 * fails the session (`.../refuse`).
 *
 * Shown on the session screen of a starting session whose row has
 * `agent_settings_confirmation`, wherever that is; it knows nothing of how the
 * session was started.
 */
export function AgentSettingsConfirmation({
  sessionId,
  confirmation,
}: AgentSettingsConfirmationProps) {
  const client = useApiClient();
  const confirm = useConfirmAgentSettingsMutation(client);
  const refuse = useRefuseAgentSettingsMutation(client);
  const busy = confirm.isPending || refuse.isPending;
  const error = confirm.error ?? refuse.error;

  return (
    <section
      className="flex flex-col gap-2 rounded-sm border border-warning/30 bg-warning/10 px-2 py-2 text-caption"
      data-testid="agent-settings-confirmation"
    >
      <div className="flex items-center gap-2">
        <Badge className="shrink-0" tone="warning">
          review
        </Badge>
        <span className="min-w-0 flex-1 wrap-break-word text-fg">
          Branch{' '}
          <span className="font-mono text-code font-medium">
            {confirmation.branch}
          </span>{' '}
          changes agent configuration compared with the repository&apos;s
          default branch. Review the changes before Claude Code runs with them.
        </span>
      </div>
      <ul className="flex flex-col gap-2" data-testid="agent-settings-changes">
        {confirmation.agent_config_changes.map((change) => (
          <li key={change.path} className="flex flex-col gap-1">
            <span
              className="break-all font-mono text-code font-medium text-fg"
              data-testid="agent-settings-path"
            >
              {change.path}
            </span>
            {change.diff.length > 0 && (
              <pre
                className="max-h-60 overflow-auto rounded-sm border border-border-default bg-surface-sunken p-2 font-mono text-code text-fg-muted"
                data-testid="agent-settings-diff"
              >
                {change.diff}
              </pre>
            )}
            {change.diff_truncated && (
              <span className="text-fg-subtle">
                {change.diff.length > 0
                  ? 'The diff is too large to show in full.'
                  : 'The diff is too large to show.'}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-fg-subtle">
        Commit <span className="font-mono">{confirmation.commit}</span>.
      </p>
      {error && (
        <p className="text-danger" role="alert" data-testid="agent-settings-error">
          {failureMessage(error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => refuse.mutate(sessionId)}
          data-testid="agent-settings-refuse"
        >
          Don&apos;t start
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() =>
            confirm.mutate({ sessionId, commit: confirmation.commit })
          }
          data-testid="agent-settings-confirm"
        >
          Start
        </Button>
      </div>
    </section>
  );
}
