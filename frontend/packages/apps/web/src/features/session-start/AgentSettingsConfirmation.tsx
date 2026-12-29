import {
  useConfirmAgentSettingsMutation,
  useRefuseAgentSettingsMutation,
} from '@delta/api-client';
import { displayBranch, type SessionId } from '@delta/model';
import { Badge, Button } from '@delta/ui-kit';
import type { AgentSettingsConfirmation as PendingConfirmation } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { AgentConfigChanges } from '../launch-trust/AgentConfigChanges';

interface AgentSettingsConfirmationProps {
  /** The starting session that waits for the confirmation. */
  sessionId: SessionId;
  /** What it waits on: its row's `agent_settings_confirmation`. */
  confirmation: PendingConfirmation;
}

/**
 * The question a session started in a repository asks once its clone is in
 * place, when its branch changes agent configuration of its own (hooks, MCP
 * servers, `CLAUDE.md`) compared with its merge base with the default branch:
 * the session stays starting, with no agent, until the user answers.
 *
 * It shows the branch, every changed path with its diff, and the commit, and
 * offers **Start**, which confirms that very commit
 * (`POST /api/sessions/{id}/agent-settings/confirm`) and lets the launch go
 * on, and **Don't start**, which refuses (`.../refuse`) and ends the session
 * as failed, keeping what was sent to it. Either answer refetches the session
 * list, whose row then no longer carries the question; a refused answer (the
 * session waits for another commit by then, or for nothing) is said inline,
 * and the refetched row shows what it waits for now.
 */
export function AgentSettingsConfirmation({
  sessionId,
  confirmation,
}: AgentSettingsConfirmationProps) {
  const client = useApiClient();
  const confirm = useConfirmAgentSettingsMutation(client);
  const refuse = useRefuseAgentSettingsMutation(client);
  const answering = confirm.isPending || refuse.isPending;
  const failure = confirm.error ?? refuse.error;

  return (
    <div
      className="flex flex-col gap-2 rounded-sm border border-warning/30 bg-warning/10 px-2 py-1.5 text-caption"
      data-testid="agent-settings-confirmation"
      role="group"
      aria-label="Confirm the branch's agent settings"
    >
      <div className="flex items-start gap-2">
        <Badge className="shrink-0" tone="warning">
          confirm
        </Badge>
        <p className="min-w-0 flex-1 wrap-break-word text-fg">
          The branch{' '}
          <span className="font-mono text-code" title={confirmation.branch}>
            {displayBranch(confirmation.branch)}
          </span>{' '}
          changes agent configuration (hooks, MCP servers, CLAUDE.md) compared
          with the repository&apos;s default branch. Review the changes before
          Claude Code runs with them.
        </p>
      </div>
      <div className="max-h-80 overflow-auto">
        <AgentConfigChanges changes={confirmation.agent_config_changes} />
      </div>
      <p className="text-fg-subtle">
        Commit <span className="font-mono">{confirmation.commit}</span>.{' '}
        <strong className="font-medium">Start</strong> runs Claude Code with
        these changes; <strong className="font-medium">Don&apos;t start</strong>{' '}
        ends this session without running it, keeping what you wrote.
      </p>
      {failure !== null && (
        <p
          className="text-danger"
          data-testid="agent-settings-confirmation-error"
          role="alert"
        >
          {failure.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={answering}
          onClick={() => {
            confirm.reset();
            refuse.mutate(sessionId);
          }}
          data-testid="agent-settings-refuse"
        >
          Don&apos;t start
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={answering}
          onClick={() => {
            refuse.reset();
            confirm.mutate({ sessionId, commit: confirmation.commit });
          }}
          data-testid="agent-settings-confirm"
        >
          Start
        </Button>
      </div>
    </div>
  );
}
