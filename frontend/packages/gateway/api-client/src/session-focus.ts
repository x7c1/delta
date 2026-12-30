import type { SessionId } from '@delta/model';
import type { SessionListItem } from '@delta/wire-gen';

/**
 * When a listed session was last active, in epoch milliseconds: its
 * `last_activity_at`, falling back to its own `created_at` while it has no
 * messages — the same key the server orders closed sessions by. A timestamp
 * that does not parse ranks below every one that does.
 */
function lastActiveAt(item: SessionListItem): number {
  const parsed = Date.parse(item.last_activity_at ?? item.session.created_at);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

/**
 * The session to focus when the user has not picked one: among the open
 * sessions in `items`, the one active most recently (ties go to the one listed
 * first); when none is open, the first listed session; `null` when `items`
 * holds nothing but `excluded`, or nothing at all.
 *
 * The list's head is not that session: the server lists open sessions in the
 * order they were opened, so the head is the oldest-opened open session, which
 * need not be the one in use. `excluded` is never returned, so a session that is
 * going away cannot be picked to replace itself.
 */
export function mostRecentlyActiveSession(
  items: Iterable<SessionListItem>,
  excluded?: SessionId,
): SessionId | null {
  let bestOpen: SessionListItem | null = null;
  let firstListed: SessionListItem | null = null;
  for (const item of items) {
    if (item.session.id === excluded) {
      continue;
    }
    firstListed ??= item;
    if (
      item.open &&
      (bestOpen === null || lastActiveAt(item) > lastActiveAt(bestOpen))
    ) {
      bestOpen = item;
    }
  }
  return (bestOpen ?? firstListed)?.session.id ?? null;
}
