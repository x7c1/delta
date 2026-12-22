import { Button } from '@delta/ui-kit';
import { copyOutcome, useCopy } from '../../../hooks/useCopy';
import { exactBytes, formatBytes } from './formatBytes';

/**
 * The pieces every Storage block draws a file or directory with, so a path
 * reads the same in the inventory, the worktree list and the snapshot list.
 */

/**
 * A path in monospace, truncated from the left on overflow so the file name —
 * the part that tells two paths apart — stays visible. The `rtl` container
 * puts the ellipsis at the start; the `<bdi>` keeps the path itself reading
 * left to right, leading `/` included.
 */
export function PathText({ value }: { value: string }) {
  return (
    <span
      className="min-w-0 flex-1 truncate text-left font-mono text-code text-fg [direction:rtl]"
      title={value}
    >
      <bdi>{value}</bdi>
    </span>
  );
}

/** A byte count humanised, with the exact count in a tooltip. */
export function Size({ bytes }: { bytes: number }) {
  return (
    <span
      className="shrink-0 text-caption tabular-nums text-fg-subtle"
      title={exactBytes(bytes)}
    >
      {formatBytes(bytes)}
    </span>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const { state, copy } = useCopy();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="shrink-0"
      onClick={() => copy(value)}
      aria-label={`Copy ${label}`}
    >
      {copyOutcome(state) ?? 'Copy'}
    </Button>
  );
}

/** The final component of `path` (`/a/b/delta.db.bak-v3` → `delta.db.bak-v3`). */
export function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/** The message of a failed request, for a line under the control that made it. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request failed.';
}
