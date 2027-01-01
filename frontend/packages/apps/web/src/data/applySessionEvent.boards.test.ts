/**
 * Board events: what a `board_comments_changed` and a `board_deleted` mark
 * stale.
 *
 * Shared fixtures live in applySessionEvent.testkit.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@delta/api-client';
import { applySessionEvent } from './applySessionEvent';
import { FOCUSED, resetApplySessionEventState } from './applySessionEvent.testkit';

const PATH = 'docs/a.board.json';

describe('applySessionEvent on board_comments_changed', () => {
  beforeEach(resetApplySessionEventState);

  it("refreshes that board's discussion list and every discussion of it held, and nothing else", () => {
    const queryClient = new QueryClient();
    const discussions = queryKeys.sessionBoardDiscussions(FOCUSED, PATH);
    const discussion = queryKeys.sessionBoardDiscussion(FOCUSED, PATH, 't-1');
    const otherDiscussion = queryKeys.sessionBoardDiscussion(FOCUSED, PATH, 't-2');
    const otherBoard = queryKeys.sessionBoardDiscussions(FOCUSED, 'docs/b.board.json');
    const otherSession = queryKeys.sessionBoardDiscussions('sess-2', PATH);
    const board = queryKeys.sessionBoard(FOCUSED, PATH);
    for (const key of [discussions, discussion, otherDiscussion, otherBoard, otherSession, board]) {
      queryClient.setQueryData(key, {});
    }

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

    const stale = (key: readonly unknown[]) =>
      queryClient.getQueryState(key)?.isInvalidated ?? false;
    expect(stale(discussions)).toBe(true);
    expect(stale(discussion)).toBe(true);
    expect(stale(otherDiscussion)).toBe(true);
    expect(stale(otherBoard)).toBe(false);
    expect(stale(otherSession)).toBe(false);
    expect(stale(board)).toBe(false);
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
