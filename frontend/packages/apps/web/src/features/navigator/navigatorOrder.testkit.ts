/**
 * The list rows the `navigatorOrder` and `heldOrder` tests order.
 *
 * Not a test file itself: the `.testkit.` segment keeps it outside vitest's
 * `*.test.*` include glob.
 */
import type { SessionListItem, SessionStatus } from '@delta/wire-gen';

/**
 * A listed session in `status`, opened `openedAt` (a day of January 2026);
 * open when active, starting when spawning, closed otherwise.
 */
export function listItem(
  id: string,
  status: Extract<SessionStatus, 'spawning' | 'active' | 'ended' | 'failed'>,
  openedAt = 1,
  title: string | null = null,
): SessionListItem {
  return {
    session: {
      id,
      cwd: `/home/dev/${id}`,
      transcript_path: '',
      title,
      status,
      created_at: '2026-01-01T00:00:00Z',
      opened_at: `2026-01-${String(openedAt).padStart(2, '0')}T00:00:00.000Z`,
      branch_at_launch: 'main',
      repo_root: `/home/dev/${id}`,
      repository_display_name: `dev/${id}`,
      provider: 'claude',
      provider_session_id: null,
      provider_thread_id: null,
      pull_request_number: null,
      failure_reason: null,
      closed_reason: null,
    },
    open: status === 'active',
    pane_starting: false,
    hooks_unreachable: false,
    agent_settings_confirmation: null,
    turn: { state: 'idle', send_id: null, thread_id: null },
    running_subagents: [],
    main_thread_id: 1,
    threads: [
      {
        id: 1,
        session_id: id,
        title: 'main',
        parent_thread_id: null,
        root_message_uuid: null,
        locator_quote: null,
        created_at: '2026-01-01T00:00:00Z',
        last_activity_at: null,
      },
    ],
    last_activity_at: null,
  };
}

/** The ids of `items`, in order. */
export const ids = (items: readonly SessionListItem[]) =>
  items.map((item) => item.session.id);
