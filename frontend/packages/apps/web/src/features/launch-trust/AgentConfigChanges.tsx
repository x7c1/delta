import type { AgentConfigChange } from '@delta/wire-gen';

/**
 * The agent-configuration changes a launch is asked about: every changed path,
 * each with its unified diff (monospace, scrolling within its box), and a note
 * where the diff was cut short or left out for its size.
 *
 * Shared by the launch-trust dialog, asked before a session is sent, and the
 * agent-settings confirmation a session started in a repository shows after
 * its clone, so the two show a change the same way.
 */
export function AgentConfigChanges({
  changes,
}: {
  changes: AgentConfigChange[];
}) {
  return (
    <ul className="flex flex-col gap-3" data-testid="agent-config-changes">
      {changes.map((change) => (
        <li key={change.path} className="flex flex-col gap-1">
          <span
            className="break-all font-mono text-code font-medium text-fg"
            data-testid="agent-config-path"
          >
            {change.path}
          </span>
          {change.diff.length > 0 && (
            <pre
              className="max-h-80 overflow-auto rounded-sm border border-border-default bg-surface-sunken p-2 font-mono text-code text-fg-muted"
              data-testid="agent-config-diff"
            >
              {change.diff}
            </pre>
          )}
          {change.diff_truncated && (
            <span className="text-caption text-fg-subtle">
              {change.diff.length > 0
                ? 'The diff is too large to show in full.'
                : 'The diff is too large to show.'}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
