import { useMemo } from 'react';
import type { SessionListItem } from '@delta/wire-gen';
import { useLiveStore } from '../../store/liveStore';
import { navigatorOrder, type NavigatorOrder } from './navigatorOrder';

/**
 * {@link navigatorOrder} over `sessions` with the launches this window
 * tracks, memoized: the order the session list and the collapsed rail both
 * show.
 */
export function useNavigatorOrder(
  sessions: readonly SessionListItem[],
): NavigatorOrder {
  const spawns = useLiveStore((state) => state.spawns);
  return useMemo(
    () =>
      navigatorOrder(
        sessions,
        spawns.map((spawn) => spawn.sessionId),
      ),
    [sessions, spawns],
  );
}
