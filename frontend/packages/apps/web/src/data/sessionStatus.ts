import type { SessionStatus } from '@delta/wire-gen';

/**
 * Whether a session in `status` is still starting: listed and focusable, but
 * with no agent bound to it yet. Two statuses are: `spawning`, a launch in
 * flight, and `preparing`, a session started from a repository that waits for
 * Delta to clone it before its launch can start. The page treats them alike —
 * the session is shown as starting, its composer takes sends and shows them
 * queued, and closing it cancels the start — and only the session screen tells
 * a preparing one apart, by showing how far the clone has got.
 */
export function isStartingStatus(status: SessionStatus): boolean {
  return status === 'spawning' || status === 'preparing';
}
