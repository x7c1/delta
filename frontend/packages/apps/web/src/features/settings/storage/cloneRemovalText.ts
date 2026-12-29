import type { KeptItem, RemoveSessionResponse } from '@delta/wire-gen';

/**
 * How a removal speaks of one of Delta's own clones, which live at
 * `<home>/repos/<owner>/<repo>`: by the repository they are of, and a kept
 * one also by its path.
 */

/** Why a clone was kept, after the colon. */
const CLONE_KEEP_REASON_TEXT: Partial<Record<KeptItem['reason'], string>> = {
  dirty: 'it has uncommitted changes',
  unpushed_commits: 'it has commits not pushed to any remote',
  stash: 'it has a stash',
  worktree_left: 'a worktree still uses it',
  in_use_by_another_session: 'another session uses it',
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

/**
 * `Kept the clone of <owner>/<repo> at <path>: <reason>`. The path is given
 * because a kept clone holds work the user may want to push or remove, and
 * it sits under Delta's home, where they do not otherwise look.
 */
export function keptCloneText(item: KeptItem): string {
  return `Kept the clone of ${cloneRepository(item.target)} at ${item.target}: ${keptCloneReason(item)}`;
}

/**
 * The sentences a single removal's answer says about Delta's clone: one for
 * each clone removed or kept, each ending in a full stop. Empty when the
 * session worked from no clone of Delta's.
 */
export function cloneSentences(removal: RemoveSessionResponse): string[] {
  return [
    ...removal.removed
      .filter((item) => item.kind === 'clone')
      .map((item) => `${removedCloneText(item.target)}.`),
    ...removal.kept
      .filter((item) => item.kind === 'clone')
      .map((item) => `${keptCloneText(item)}.`),
  ];
}
