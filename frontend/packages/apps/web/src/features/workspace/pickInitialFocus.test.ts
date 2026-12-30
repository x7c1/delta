import { describe, expect, it } from 'vitest';
import type { SessionListItem } from '@delta/wire-gen';
import { NEW_SESSION_FOCUS } from '../../store/navStore';
import { pickInitialFocus } from './pickInitialFocus';

/** A listed session, `open` or not, created and last active at the given times. */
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

describe('pickInitialFocus', () => {
  it('focuses the open session active most recently, not the list head', () => {
    // The server lists open sessions oldest-opened first; the head is not the
    // one in use.
    const sessions = [
      item('open-old', true, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
      item('open-busy', true, '2026-01-02T00:00:00Z', '2026-01-05T00:00:00Z'),
      item('closed', false, '2026-01-01T00:00:00Z', '2026-01-06T00:00:00Z'),
    ];
    expect(pickInitialFocus(sessions)).toBe('open-busy');
  });

  it("falls back to an open session's created_at when it has no activity", () => {
    const sessions = [
      item('open-new', true, '2026-01-07T00:00:00Z', null),
      item('open-old', true, '2026-01-01T00:00:00Z', '2026-01-05T00:00:00Z'),
    ];
    expect(pickInitialFocus(sessions)).toBe('open-new');
  });

  it('focuses the first closed session when none is open', () => {
    const sessions = [
      item('closed-recent', false, '2026-01-01T00:00:00Z', '2026-01-06T00:00:00Z'),
      item('closed-older', false, '2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z'),
    ];
    expect(pickInitialFocus(sessions)).toBe('closed-recent');
  });

  it('focuses the new-session screen when the list is empty', () => {
    expect(pickInitialFocus([])).toBe(NEW_SESSION_FOCUS);
  });
});
