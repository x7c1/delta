/**
 * Board events: what a `board_comments_changed` refetches and a
 * `board_deleted` marks stale.
 *
 * Shared fixtures live in applySessionEvent.testkit.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { queryKeys } from '@delta/api-client';
import { applySessionEvent } from './applySessionEvent';
import { FOCUSED, resetApplySessionEventState } from './applySessionEvent.testkit';

const PATH = 'docs/a.board.json';

describe('applySessionEvent on board_comments_changed', () => {
  beforeEach(resetApplySessionEventState);

  /** A `board_comments_changed` for `PATH`, made by the focused session. */
  const changed = (queryClient: QueryClient) =>
    applySessionEvent(
      {
        kind: 'board_comments_changed',
        session_id: FOCUSED,
        path: PATH,
        discussion_id: 't-1',
      },
      queryClient,
      null,
      FOCUSED,
    );

  /**
   * A board pane's discussion queries, as the pane holds them: the list and
   * the discussion it shows, observed, each counting its fetches once the
   * first has settled.
   */
  async function showDiscussions(
    queryClient: QueryClient,
    sessionId: string,
    path: string,
  ): Promise<{ fetches: () => number; stop: () => void }> {
    let fetches = -2;
    const observers = [
      queryKeys.sessionBoardDiscussions(sessionId, path),
      queryKeys.sessionBoardDiscussion(sessionId, path, 't-1'),
    ].map(
      (queryKey) =>
        new QueryObserver(queryClient, {
          queryKey,
          queryFn: () => {
            fetches += 1;
            return {};
          },
          staleTime: Infinity,
        }),
    );
    const stops = observers.map((observer) => observer.subscribe(() => {}));
    await vi.waitFor(() =>
      expect(observers.every((observer) => observer.getCurrentResult().isSuccess)).toBe(true),
    );
    return { fetches: () => fetches, stop: () => stops.forEach((stop) => stop()) };
  }

  const stale = (queryClient: QueryClient, key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated ?? false;

  it('refetches the discussions of the board shown in the session that made the change', async () => {
    const queryClient = new QueryClient();
    const acting = await showDiscussions(queryClient, FOCUSED, PATH);

    changed(queryClient);

    await vi.waitFor(() => expect(acting.fetches()).toBe(2));
    acting.stop();
  });

  it('refetches the discussions of the same board shown in another session, under another path', async () => {
    const queryClient = new QueryClient();
    // Discussions are kept by the board's id: another session may show the
    // same board under another path, and the event names neither.
    const other = await showDiscussions(queryClient, 'sess-2', 'elsewhere/a.board.json');

    changed(queryClient);

    await vi.waitFor(() => expect(other.fetches()).toBe(2));
    other.stop();
  });

  it('refetches the discussions in both sessions when both show the board', async () => {
    const queryClient = new QueryClient();
    const acting = await showDiscussions(queryClient, FOCUSED, PATH);
    const other = await showDiscussions(queryClient, 'sess-2', PATH);

    changed(queryClient);

    await vi.waitFor(() => {
      expect(acting.fetches()).toBe(2);
      expect(other.fetches()).toBe(2);
    });
    acting.stop();
    other.stop();
  });

  it('fetches nothing when no pane shows a board, only marks what is cached stale', async () => {
    const queryClient = new QueryClient();
    let fetched = false;
    const discussions = queryKeys.sessionBoardDiscussions(FOCUSED, PATH);
    const otherSession = queryKeys.sessionBoardDiscussion('sess-2', PATH, 't-1');
    const board = queryKeys.sessionBoard(FOCUSED, PATH);
    for (const key of [discussions, otherSession, board]) {
      queryClient.setQueryData(key, {});
      queryClient.setQueryDefaults(key, {
        queryFn: () => {
          fetched = true;
          return {};
        },
      });
    }

    changed(queryClient);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetched).toBe(false);
    // Read afresh when a pane shows them again; the board itself is untouched.
    expect(stale(queryClient, discussions)).toBe(true);
    expect(stale(queryClient, otherSession)).toBe(true);
    expect(stale(queryClient, board)).toBe(false);
  });
});

describe('applySessionEvent on board_deleted', () => {
  beforeEach(resetApplySessionEventState);

  it("refreshes the session's board list, and nothing else", () => {
    const queryClient = new QueryClient();
    const list = queryKeys.sessionBoards(FOCUSED);
    const otherList = queryKeys.sessionBoards('sess-2');
    const board = queryKeys.sessionBoard(FOCUSED, PATH);
    const discussions = queryKeys.sessionBoardDiscussions(FOCUSED, PATH);
    for (const key of [list, otherList, board, discussions]) {
      queryClient.setQueryData(key, {});
    }

    applySessionEvent(
      { kind: 'board_deleted', session_id: FOCUSED, path: PATH, author: 'agent' },
      queryClient,
      null,
      FOCUSED,
    );

    const stale = (key: readonly unknown[]) =>
      queryClient.getQueryState(key)?.isInvalidated ?? false;
    expect(stale(list)).toBe(true);
    expect(stale(otherList)).toBe(false);
    expect(stale(board)).toBe(false);
    expect(stale(discussions)).toBe(false);
  });
});
