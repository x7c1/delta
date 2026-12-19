import type { SessionId } from '@delta/model';

/**
 * The revisions of each board that a person wrote through Delta, for the
 * page's life: those this page's own changes were answered with, and those a
 * `board_changed` event attributed to a person (another tab, say). The pane
 * marks what a new version added or changed only when no person wrote it, so
 * a person's own edit is not flashed back at them while the agent's still is.
 */

/** How many revisions are kept per board; older ones are forgotten. */
const KEPT_PER_BOARD = 32;

const revisions = new Map<string, string[]>();

function boardKey(sessionId: SessionId, path: string): string {
  return `${sessionId}\u0000${path}`;
}

/** Remember that a person wrote `revision` of the board at `path`. */
export function notePersonRevision(
  sessionId: SessionId,
  path: string,
  revision: string,
): void {
  const key = boardKey(sessionId, path);
  const kept = revisions.get(key) ?? [];
  if (kept.includes(revision)) {
    return;
  }
  revisions.set(key, [...kept, revision].slice(-KEPT_PER_BOARD));
}

/** Whether a person wrote `revision` of the board at `path`. */
export function isPersonRevision(
  sessionId: SessionId,
  path: string,
  revision: string,
): boolean {
  return revisions.get(boardKey(sessionId, path))?.includes(revision) ?? false;
}

/** Forget every revision. For tests, which share one module. */
export function forgetPersonRevisions(): void {
  revisions.clear();
}
