import { useEffect, useRef } from 'react';
import type { SessionId } from '@delta/model';
import type { NavigatorOrder } from './navigatorOrder';

/**
 * Bring a session just started or resumed into view: whenever a session joins
 * the open sessions of `order` — a launch accepted, or a closed session
 * opened again — call `reveal` with its index in `order.rows`. It is listed
 * below every open session, which is off screen once the open sessions do not
 * fit; `reveal` scrolls the list so that it shows.
 *
 * When several join at once (a refetch that caught up with more than one),
 * the lowest is revealed. Nothing is revealed as the list first fills — every
 * session would be joining then — nor when sessions leave, move among the
 * open ones, or are added below them as more pages load.
 */
export function useRevealOpenedSession(
  order: NavigatorOrder,
  reveal: (index: number) => void,
): void {
  const previous = useRef<{ open: Set<SessionId>; listed: number } | null>(
    null,
  );
  // Read through a ref so that a fresh `reveal` each render does not count
  // as a change of the order. Declared before the effect below, so it runs
  // first and that effect sees this render's `reveal`.
  const latestReveal = useRef(reveal);
  useEffect(() => {
    latestReveal.current = reveal;
  });
  useEffect(() => {
    const open = new Set(
      order.rows.slice(0, order.openCount).map((item) => item.session.id),
    );
    const before = previous.current;
    previous.current = { open, listed: order.rows.length };
    if (before === null || before.listed === 0) {
      return;
    }
    for (let index = order.openCount - 1; index >= 0; index -= 1) {
      if (!before.open.has(order.rows[index].session.id)) {
        latestReveal.current(index);
        return;
      }
    }
  }, [order]);
}
