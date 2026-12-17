import { useCallback } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { create } from 'zustand';
import {
  useSessionBoardQuery,
  useSessionBoardsQuery,
  type BoardRevalidation,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type {
  BoardEntry,
  BoardListResponse,
  BoardResponse,
} from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';

/**
 * How the pane keeps the board it shows current. A write through the board
 * API is pushed: its `board_changed` event on `/ws` revalidates the named
 * board and the list at once (see `applySessionEvent`). A change made outside
 * Delta — an editor, a `git checkout` — is announced by nothing, since Delta
 * does not watch files, so the pane also revalidates when the window regains
 * focus and every few seconds while the page is visible (TanStack Query skips
 * the interval while the page is hidden). An unchanged board costs a `304`.
 */
export const BOARD_REVALIDATION: BoardRevalidation = {
  refetchInterval: 5_000,
  refetchOnWindowFocus: true,
};

/**
 * The board path chosen in each session's picker, for this page load. A
 * session with no choice, or whose chosen board is gone, shows its first
 * board.
 */
const useBoardChoiceStore = create<{
  chosenBySession: Record<SessionId, string>;
  choose: (sessionId: SessionId, path: string) => void;
}>()((set) => ({
  chosenBySession: {},
  choose: (sessionId, path) =>
    set((state) => ({
      chosenBySession: { ...state.chosenBySession, [sessionId]: path },
    })),
}));

/** Forget every session's choice. For tests, which share one module. */
export function forgetBoardChoices(): void {
  useBoardChoiceStore.setState({ chosenBySession: {} });
}

/** What the board pane shows for a session. */
export interface SessionBoard {
  /** The session's board files. */
  list: UseQueryResult<BoardListResponse>;
  /** The listed boards, in the server's order (by path). */
  boards: BoardEntry[];
  /** The path of the board shown, or `null` while there is none. */
  selectedPath: string | null;
  /** Show the board at `path`, and remember the choice for the session. */
  choose: (path: string) => void;
  /** The board shown. */
  board: UseQueryResult<BoardResponse>;
}

/**
 * The boards of `sessionId` and the one the pane shows: the list and the
 * chosen board, read through TanStack Query and kept current as
 * {@link BOARD_REVALIDATION} describes, including on `board_changed`.
 */
export function useSessionBoard(sessionId: SessionId): SessionBoard {
  const client = useApiClient();
  const list = useSessionBoardsQuery(client, sessionId, BOARD_REVALIDATION);
  const boards = list.data?.boards ?? [];
  const chosen = useBoardChoiceStore(
    (state) => state.chosenBySession[sessionId],
  );
  const chooseFor = useBoardChoiceStore((state) => state.choose);
  const choose = useCallback(
    (path: string) => chooseFor(sessionId, path),
    [chooseFor, sessionId],
  );
  const selectedPath = boards.some((entry) => entry.path === chosen)
    ? chosen
    : (boards[0]?.path ?? null);
  const board = useSessionBoardQuery(
    client,
    sessionId,
    selectedPath,
    BOARD_REVALIDATION,
  );
  return { list, boards, selectedPath, choose, board };
}
