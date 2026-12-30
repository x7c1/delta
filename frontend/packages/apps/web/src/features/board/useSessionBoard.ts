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
 * the interval while the page is hidden). An unchanged board, and an unchanged
 * list, costs a `304`.
 */
export const BOARD_REVALIDATION: BoardRevalidation = {
  refetchInterval: 5_000,
  refetchOnWindowFocus: true,
};

/** localStorage key for the board chosen in each session's tabs. */
export const BOARD_CHOICE_STORAGE_KEY = 'delta.board.chosen';

/**
 * How many sessions' choices are kept in storage. Choosing in a session
 * moves it to the newest place, and the oldest beyond this are dropped, so
 * the stored map does not grow with every session ever opened.
 */
const STORED_CHOICES_LIMIT = 200;

/**
 * The choices stored by an earlier page load. Stored data that is not an
 * object (hand-edited, or left by another build) reads as no choice, as does
 * any storage failure; an entry whose value is not a string is dropped.
 */
function readStoredChoices(): Record<SessionId, string> {
  try {
    const raw = window.localStorage.getItem(BOARD_CHOICE_STORAGE_KEY);
    if (raw === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

/** Store the choices for the next page load. */
function writeStoredChoices(chosen: Record<SessionId, string>): void {
  try {
    window.localStorage.setItem(BOARD_CHOICE_STORAGE_KEY, JSON.stringify(chosen));
  } catch {
    // Storage may be unavailable (private mode, quota). The in-memory choice
    // still holds for the rest of the page load.
  }
}

/**
 * The board path chosen in each session's tabs. Kept in memory, which is
 * what the pane reads, and written through to `localStorage` so a reload
 * shows the same board. A session with no choice, or whose chosen board is
 * gone, shows its first board.
 */
const useBoardChoiceStore = create<{
  chosenBySession: Record<SessionId, string>;
  choose: (sessionId: SessionId, path: string) => void;
}>()((set) => ({
  chosenBySession: readStoredChoices(),
  choose: (sessionId, path) =>
    set((state) => {
      const others = Object.entries(state.chosenBySession).filter(
        ([session]) => session !== sessionId,
      );
      const chosenBySession = Object.fromEntries(
        [...others, [sessionId, path]].slice(-STORED_CHOICES_LIMIT),
      );
      writeStoredChoices(chosenBySession);
      return { chosenBySession };
    }),
}));

/** Show the board at `path` in `sessionId`'s pane, from outside the pane. */
export function chooseBoard(sessionId: SessionId, path: string): void {
  useBoardChoiceStore.getState().choose(sessionId, path);
}

/** Forget every session's choice, stored ones too. For tests, which share one module. */
export function forgetBoardChoices(): void {
  useBoardChoiceStore.setState({ chosenBySession: {} });
  try {
    window.localStorage.removeItem(BOARD_CHOICE_STORAGE_KEY);
  } catch {
    // Nothing stored to forget.
  }
}

/**
 * Drop the in-memory choices and read the stored ones again, as a page
 * reload would. For tests.
 */
export function reloadBoardChoices(): void {
  useBoardChoiceStore.setState({ chosenBySession: readStoredChoices() });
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
