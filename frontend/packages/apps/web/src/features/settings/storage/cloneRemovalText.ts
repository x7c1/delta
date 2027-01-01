import type { KeptItem } from '@delta/wire-gen';

/**
 * How Storage speaks of one of Delta's own clones, which live at
 * `<home>/repos/<owner>/<repo>`: by the repository they are of, and a kept
 * one also by its path.
 */

/** Why a clone was kept, after the colon. */
const CLONE_KEEP_REASON_TEXT: Partial<Record<KeptItem['reason'], string>> = {
  dirty: 'it has uncommitted changes',
  unpushed_commits: 'it has commits not pushed to any remote',
  stash: 'it has a stash',
  worktree_left: 'a worktree still uses it',
  in_use_by_another_session: 'a listed session uses it',
  failed: 'removing it failed',
};

/** `<owner>/<repo>` of the clone at `path`: its last two path segments. */
export function cloneRepository(path: string): string {
  return path.split('/').filter(Boolean).slice(-2).join('/');
}

/** `Removed the clone of <owner>/<repo>`. */
export function removedCloneText(path: string): string {
  return `Removed the clone of ${cloneRepository(path)}`;
}

/** Why a clone is kept for `reason`, with the server's `detail` appended. */
export function cloneKeepReasonText(
  reason: KeptItem['reason'],
  detail: string | null,
): string {
  const text = CLONE_KEEP_REASON_TEXT[reason] ?? reason;
  return detail ? `${text}: ${detail}` : text;
}

/** Why a kept clone stays, with the server's detail appended. */
export function keptCloneReason(item: KeptItem): string {
  return cloneKeepReasonText(item.reason, item.detail);
}
