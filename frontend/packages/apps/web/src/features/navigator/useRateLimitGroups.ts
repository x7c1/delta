import { useMemo } from 'react';
import type { SessionListItem } from '@delta/wire-gen';
import { useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import {
  footerRateLimitGroups,
  type FooterRateLimitGroup,
} from './footerRateLimitGroups';

/**
 * The account meters to show for what is focused now (see
 * {@link footerRateLimitGroups}), for the list's footer and the rail alike.
 */
export function useRateLimitGroups(
  sessions: readonly SessionListItem[],
): FooterRateLimitGroup[] {
  const focusedSessionId = useNavStore((state) => state.focusedSessionId);
  const rateLimitsByProvider = useLiveStore((state) => state.rateLimits);
  // The providers whose windows are still a restored guess — an observation
  // over an hour old (a fresher restore is left looking live) that no live
  // snapshot has restated — mapped to when each was observed. The map shrinks
  // (never grows) as live snapshots land, so the meters return to normal
  // without a reload.
  const restoredRateLimitsObservedAt = useLiveStore(
    (state) => state.restoredRateLimitsObservedAt,
  );
  // Memoized because the list re-renders on every scroll frame, and the lookup
  // walks the whole loaded list.
  return useMemo(
    () =>
      footerRateLimitGroups(
        sessions,
        focusedSessionId,
        rateLimitsByProvider,
        restoredRateLimitsObservedAt,
      ),
    [sessions, focusedSessionId, rateLimitsByProvider, restoredRateLimitsObservedAt],
  );
}
