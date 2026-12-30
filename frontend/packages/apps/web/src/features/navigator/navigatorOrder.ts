import type { SessionId } from '@delta/model';
import type { SessionListItem } from '@delta/wire-gen';
import { isStartingStatus } from '../../data/sessionStatus';

/**
 * The navigator's rows in display order, and how many of them, from the top,
 * are the open sessions. Every row after those is a closed session.
 */
export interface NavigatorOrder {
  rows: readonly SessionListItem[];
  openCount: number;
}

/**
 * The navigator's display order: the open sessions in the order they were
 * opened, oldest first, then the closed ones in the server's order (most
 * recently active first). A session just started or resumed is therefore
 * listed below every open session, and the tiles and cards already there keep
 * their places — which is what lets the collapsed column, whose tiles are told
 * apart by position, be read at a glance.
 *
 * The server already lists its open sessions that way — every live session,
 * a launch in flight included, by `opened_at` — ahead of the closed ones. What
 * this adds are the launches this window started and still tracks
 * (`launchedIds`, see `SpawnItem`): a launch is tracked from the moment its
 * first send is accepted until it binds (`session_registered`), or — when it
 * fails — until the user retries or removes it. A failed launch is a closed
 * session in the server's order, so left there it would drop from the open
 * sessions to below them; it is kept among the open sessions instead, at the
 * place its opening gives it, where it stood while it was starting. A launch
 * that binds stays where it was too, since the server lists it there.
 *
 * Only a row still shown as launching or failed is kept so. The registry is
 * released by events, and the live stream does not replay what it missed
 * while reconnecting: a launch whose `session_registered` was lost stays
 * tracked as spawning, but its row comes back `active` on the resync refetch,
 * and is then placed by the server's order like any other. A launched id that
 * is not in the loaded pages has no row to place, and a session the page walk
 * listed twice (see `WorkspaceScreen`) is placed once.
 *
 * The open sessions are the server's leading rows that are open or starting
 * ({@link isListedOpen}).
 */
export function navigatorOrder(
  sessions: readonly SessionListItem[],
  launchedIds: readonly SessionId[],
): NavigatorOrder {
  const launched = new Set(launchedIds);
  const kept = new Map<SessionId, SessionListItem>();
  const rest: SessionListItem[] = [];
  for (const item of sessions) {
    if (!launched.has(item.session.id) || !isLaunching(item)) {
      rest.push(item);
    } else if (!kept.has(item.session.id)) {
      kept.set(item.session.id, item);
    }
  }
  let serverOpen = 0;
  while (serverOpen < rest.length && isListedOpen(rest[serverOpen])) {
    serverOpen += 1;
  }
  if (kept.size === 0) {
    return { rows: sessions, openCount: serverOpen };
  }
  const open = [...rest.slice(0, serverOpen), ...kept.values()].sort(
    byOpening,
  );
  return { rows: [...open, ...rest.slice(serverOpen)], openCount: open.length };
}

/**
 * Whether the server lists the row among its open sessions: open, or still
 * starting (a launch in flight counts as live before anything binds to it).
 */
export function isListedOpen(item: SessionListItem): boolean {
  return item.open || isStartingStatus(item.session.status);
}

/** Whether the row is still a launch: starting, or ended without binding. */
function isLaunching(item: SessionListItem): boolean {
  return (
    isStartingStatus(item.session.status) || item.session.status === 'failed'
  );
}

/**
 * The server's order of its open sessions: `opened_at` ascending, then `id`
 * ascending. Both are compared as strings: `opened_at` always has the same
 * millisecond form, so its text orders as its time does.
 */
function byOpening(a: SessionListItem, b: SessionListItem): number {
  return (
    compare(a.session.opened_at, b.session.opened_at) ||
    compare(a.session.id, b.session.id)
  );
}

function compare(x: string, y: string): number {
  return x < y ? -1 : x > y ? 1 : 0;
}
