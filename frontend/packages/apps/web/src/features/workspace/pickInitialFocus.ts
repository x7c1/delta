import { mostRecentlyActiveSession } from '@delta/api-client';
import type { SessionListItem } from '@delta/wire-gen';
import { NEW_SESSION_FOCUS, type FocusedSession } from '../../store/navStore';

/**
 * The session to focus on load, picked from the session list by
 * {@link mostRecentlyActiveSession}, else the new-session sentinel when the
 * list is empty.
 */
export function pickInitialFocus(sessions: SessionListItem[]): FocusedSession {
  return mostRecentlyActiveSession(sessions) ?? NEW_SESSION_FOCUS;
}
