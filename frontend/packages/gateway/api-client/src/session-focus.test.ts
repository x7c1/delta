import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { SessionListItem, SessionsResponse } from '@delta/wire-gen';
import { nextFocusedSessionId } from './cache';
import { queryKeys } from './query-keys';
import { mostRecentlyActiveSession } from './session-focus';

/**
 * A listed session, `open` or not, created (and opened) and last active at the
 * given times.
 */
function item(
  id: string,
  open: boolean,
  createdAt: string,
  lastActivityAt: string | null,
): SessionListItem {
  return {
    session: {
      id,
      cwd: '/work',
      transcript_path: `/work/${id}.jsonl`,
      title: null,
      status: 'active',
      created_at: createdAt,
      opened_at: createdAt,
      branch_at_launch: null,
      repo_root: null,
      repository_display_name: null,
      provider: 'claude',
      provider_session_id: null,
      provider_thread_id: null,
      pull_request_number: null,
      failure_reason: null,
      closed_reason: null,
    },
    open,
    pane_starting: false,
    hooks_unreachable: false,
    agent_settings_confirmation: null,
    turn: { state: 'idle', send_id: null, thread_id: null },
    running_subagents: [],
    main_thread_id: 1,
    threads: [],
    last_activity_at: lastActivityAt,
  };
}

// The server's order: open sessions oldest-opened first, then closed ones by
// activity. The oldest-opened open session is not the one in use.
const listed = [
  item('open-old', true, '2026-01-01T00:00:00Z', '2026-01-04T00:00:00Z'),
  item('open-busy', true, '2026-01-02T00:00:00Z', '2026-01-05T00:00:00Z'),
  item('open-new', true, '2026-01-03T00:00:00Z', '2026-01-03T00:01:00Z'),
  item('closed-recent', false, '2026-01-01T00:00:00Z', '2026-01-06T00:00:00Z'),
  item('closed-older', false, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
];

describe('mostRecentlyActiveSession', () => {
  it('picks the open session active most recently, not the list head', () => {
    // Nor `closed-recent`, the most recently active of all: it is closed.
    expect(mostRecentlyActiveSession(listed)).toBe('open-busy');
  });

  it("falls back to an open session's created_at when it has no activity", () => {
    const sessions = [
      item('quiet', true, '2026-01-09T00:00:00Z', null),
      item('talked', true, '2026-01-01T00:00:00Z', '2026-01-08T00:00:00Z'),
    ];
    expect(mostRecentlyActiveSession(sessions)).toBe('quiet');
  });

  it('compares instants, not strings, when timestamps differ in precision', () => {
    // As strings `…00:00.500Z` sorts before `…00:00Z`; as times it is later.
    const sessions = [
      item('whole', true, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
      item('fraction', true, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00.500Z'),
    ];
    expect(mostRecentlyActiveSession(sessions)).toBe('fraction');
  });

  it('gives a tie to the session listed first', () => {
    const at = '2026-01-02T00:00:00Z';
    const sessions = [
      item('first', true, '2026-01-01T00:00:00Z', at),
      item('second', true, '2026-01-01T00:00:00Z', at),
    ];
    expect(mostRecentlyActiveSession(sessions)).toBe('first');
  });

  it('falls back to the first listed session when none is open', () => {
    expect(mostRecentlyActiveSession(listed.slice(3))).toBe('closed-recent');
  });

  it('skips the excluded session, open or closed', () => {
    expect(mostRecentlyActiveSession(listed, 'open-busy')).toBe('open-old');
    expect(mostRecentlyActiveSession(listed.slice(3), 'closed-recent')).toBe(
      'closed-older',
    );
  });

  it('answers null when nothing but the excluded session is listed', () => {
    expect(mostRecentlyActiveSession([])).toBeNull();
    expect(mostRecentlyActiveSession([listed[2]], 'open-new')).toBeNull();
  });
});

describe('nextFocusedSessionId', () => {
  function cached(pages: SessionListItem[][]): QueryClient {
    const queryClient = new QueryClient();
    queryClient.setQueryData<{ pages: SessionsResponse[]; pageParams: unknown[] }>(
      queryKeys.sessions,
      {
        pages: pages.map((sessions) => ({ sessions, next_cursor: null })),
        pageParams: pages.map(() => null),
      },
    );
    return queryClient;
  }

  it('hands focus to the most recently active other open session', () => {
    const queryClient = cached([listed.slice(0, 4), listed.slice(4)]);
    expect(nextFocusedSessionId(queryClient, 'open-new')).toBe('open-busy');
    // The removed session itself is never the answer, even when it was the
    // most recently active.
    expect(nextFocusedSessionId(queryClient, 'open-busy')).toBe('open-old');
  });

  it('falls back to the first other closed session when no open one remains', () => {
    const queryClient = cached([[listed[2], listed[3]], [listed[4]]]);
    expect(nextFocusedSessionId(queryClient, 'open-new')).toBe('closed-recent');
    const closedOnly = cached([[listed[3]], [listed[4]]]);
    expect(nextFocusedSessionId(closedOnly, 'closed-recent')).toBe('closed-older');
  });

  it('answers null when no other session is cached, or nothing is', () => {
    expect(nextFocusedSessionId(cached([[listed[2]]]), 'open-new')).toBeNull();
    expect(nextFocusedSessionId(new QueryClient(), 'open-new')).toBeNull();
  });
});
