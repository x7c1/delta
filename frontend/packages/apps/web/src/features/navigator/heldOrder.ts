import type { SessionId } from '@delta/model';
import type { SessionListItem } from '@delta/wire-gen';
import type { NavigatorOrder } from './navigatorOrder';

/**
 * The order the navigator showed when the pointer arrived over the list: the
 * ids of its rows, top to bottom, of which the first `openCount` were the open
 * sessions.
 */
export interface HeldIds {
  ids: SessionId[];
  openCount: number;
}

/**
 * The navigator's order while the mouse is over the list: the cards in `held`,
 * in the order they were shown in when the pointer arrived, with every session
 * opened since — started, or resumed — below the held open ones, and every
 * other session listed since below everything.
 *
 * The live order moves rows: a session that closes crosses from the open
 * group to the closed one, which is ordered by activity and so reorders as
 * conversations advance, so a card can slide away just as the user reaches
 * for it. Holding the order keeps every card the pointer can see where it was;
 * the rows take their content from `live`, so a held card still shows its
 * latest state, and a held session no longer listed is dropped.
 *
 * A session opened since the hold began goes where the live order puts it,
 * below the open sessions, so the open ones stay as they are and nothing is
 * inserted between them — the bottom of the open sessions is where the
 * session's card or tile is then found once the pointer leaves, too. That
 * includes a held closed session that was resumed, which moves up out of the
 * closed ones. A closed session listed since (a page loaded further down) goes
 * below every held one, where it displaces nothing. Like `navigatorOrder`, a
 * session the page walk listed twice is placed once.
 */
export function heldOrder(live: NavigatorOrder, held: HeldIds): NavigatorOrder {
  const byId = new Map<SessionId, SessionListItem>();
  for (const item of live.rows) {
    if (!byId.has(item.session.id)) {
      byId.set(item.session.id, item);
    }
  }
  const heldOpen = new Set(held.ids.slice(0, held.openCount));
  const placed = new Set<SessionId>();
  const rows: SessionListItem[] = [];
  const place = (id: SessionId) => {
    const item = byId.get(id);
    if (item && !placed.has(id)) {
      placed.add(id);
      rows.push(item);
    }
  };
  // The held open cards, then the sessions opened since, in the live order.
  held.ids.slice(0, held.openCount).forEach(place);
  live.rows
    .slice(0, live.openCount)
    .filter((item) => !heldOpen.has(item.session.id))
    .forEach((item) => place(item.session.id));
  const openCount = rows.length;
  // The held closed cards that are still closed, then whatever is left.
  held.ids.slice(held.openCount).forEach(place);
  live.rows.forEach((item) => place(item.session.id));
  return { rows, openCount };
}
