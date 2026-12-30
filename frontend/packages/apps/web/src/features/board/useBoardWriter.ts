import { useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys, useApplySessionBoardOpsMutation } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Board, BoardOp, BoardResponse } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import type { OperationName } from '../../reporting/failureReport';
import { reportError, reportWarning } from '../../reporting/report';
import { EMPTY_HISTORY, historyEntry, recordEdit, type BoardHistory } from './history';
import { notePersonRevision } from './personRevisions';

/**
 * An edit's operations, or a function that makes them from the board. It is
 * called just before the edit is posted, once the edits asked for earlier have
 * been answered, so it sees what they changed.
 */
export type BoardEditOps = BoardOp[] | ((board: Board) => BoardOp[]);

/**
 * The one way the pane writes a session's boards: a person's edits, and the
 * undoing and redoing of them (see `history`).
 */
export interface BoardWriter {
  /**
   * Post `ops` to the board at `path` as a person's edit. Once it is applied
   * it is that board's last edit to undo, and nothing is left to redo;
   * `onRefused` runs when it is refused. Nothing is posted when there is no
   * operation.
   */
  edit: (path: string, ops: BoardEditOps, onRefused?: () => void) => void;
  /** Undo the person's last edit of the board at `path`, if there is one. */
  undo: (path: string) => void;
  /** Redo the person's last undone edit of the board at `path`, if any. */
  redo: (path: string) => void;
}

/** What the writer tells the pane about the posts it makes. */
export interface WriteReport {
  /** Why the last post was refused, or `null` when a new one starts. */
  error: (message: string | null) => void;
  /** Read the board again: a refused post may mean it changed meanwhile. */
  refetch: () => void;
}

type WriteKind = 'edit' | 'undo' | 'redo';

/** How each kind of write is reported, and named to the user, when refused. */
const WRITES = {
  edit: { operation: 'board.edit', what: 'change the board' },
  undo: { operation: 'board.undo', what: 'undo' },
  redo: { operation: 'board.redo', what: 'redo' },
} as const satisfies Record<WriteKind, { operation: OperationName; what: string }>;

/**
 * The writer of the boards of `sessionId`. Every post goes through the API
 * client's mutation, which puts the written board into the cache, and the
 * revision it is answered with is remembered as a person's (see
 * `personRevisions`), so the pane does not mark it. A refused post leaves the
 * board as the server has it, refetches it, and says why through `report`.
 *
 * Posts go one at a time, in the order they are asked for, so an undo asked
 * while an edit is still in flight waits for it and undoes it.
 *
 * Each board's history lives with the writer, by session and path, so
 * switching boards keeps it; closing the pane or a reload starts empty. An
 * edit is recorded with the board as the cache holds it just before the post,
 * which the reverse batch is computed from. Undo posts the reverse batch to
 * the board as it is now, and redo the forward one: the agent's changes are
 * never undone. When the agent changed the board so that the batch is
 * refused — it removed a node the batch names, or took the id of an edge
 * the batch brings back — that entry is dropped and the rest of the history
 * kept. An edit whose reverse batch cannot be computed clears the history,
 * undo and redo alike, so an undo never skips over it.
 */
export function useBoardWriter(sessionId: SessionId, report: WriteReport): BoardWriter {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { mutateAsync } = useApplySessionBoardOpsMutation(client, sessionId);
  const reported = useRef(report);
  reported.current = report;
  const histories = useRef(new Map<string, BoardHistory>());
  const queue = useRef<Promise<void>>(Promise.resolve());

  return useMemo(() => {
    const keyOf = (path: string) => `${sessionId}\u0000${path}`;
    const historyOf = (path: string) => histories.current.get(keyOf(path)) ?? EMPTY_HISTORY;
    const keep = (path: string, history: BoardHistory) =>
      histories.current.set(keyOf(path), history);
    // An edit that cannot be undone ends the history: undoing what came
    // before it would skip it, and redoing would replay over it.
    const forget = (path: string) => keep(path, EMPTY_HISTORY);
    const boardAt = (path: string): Board | undefined =>
      queryClient.getQueryData<BoardResponse>(queryKeys.sessionBoard(sessionId, path))?.board;
    // Run `step` once every post asked for before it has been answered.
    const enqueue = (step: () => Promise<void>) => {
      queue.current = queue.current.then(step).catch((error: unknown) => {
        reportError('board.write', { caught: error });
      });
    };
    // Post `ops` to the board at `path`; the answer, or `undefined` when it
    // was refused (which is reported under the operation of `kind`).
    const post = async (path: string, ops: BoardOp[], kind: WriteKind) => {
      reported.current.error(null);
      try {
        const answer = await mutateAsync({ path, ops });
        notePersonRevision(sessionId, path, answer.revision);
        return answer;
      } catch (error) {
        const { operation, what } = WRITES[kind];
        reportWarning(operation, { caught: error, details: { path } });
        const message = error instanceof Error ? error.message : String(error);
        reported.current.error(`Could not ${what}: ${message}`);
        reported.current.refetch();
        return undefined;
      }
    };
    const step = (path: string, direction: 'undo' | 'redo') =>
      enqueue(async () => {
        const history = historyOf(path);
        const entry = (direction === 'undo' ? history.undo : history.redo).at(-1);
        if (entry === undefined) {
          return;
        }
        const batch = direction === 'undo' ? entry.reverse : entry.forward;
        const answer = await post(path, batch, direction);
        // Nothing else touches the history while this post is the one in
        // flight, so `entry` is still the last of its list.
        const now = historyOf(path);
        const undo = now.undo.slice(0, -1);
        const redo = now.redo.slice(0, -1);
        if (answer === undefined) {
          keep(path, direction === 'undo' ? { ...now, undo } : { ...now, redo });
          return;
        }
        keep(
          path,
          direction === 'undo'
            ? { undo, redo: [...now.redo, entry] }
            : { undo: [...now.undo, entry], redo },
        );
      });

    return {
      edit: (path: string, asked: BoardEditOps, onRefused?: () => void) =>
        enqueue(async () => {
          const before = boardAt(path);
          const ops =
            typeof asked !== 'function' ? asked : before === undefined ? [] : asked(before);
          if (ops.length === 0) {
            return;
          }
          const answer = await post(path, ops, 'edit');
          if (answer === undefined) {
            onRefused?.();
            return;
          }
          if (before === undefined) {
            // The edit stays, but there is nothing to compute its undo from.
            reportWarning('board.history-base', { details: { path } });
            forget(path);
            return;
          }
          try {
            keep(path, recordEdit(historyOf(path), historyEntry(before, ops, answer.applied)));
          } catch (error) {
            // The board read before the post did not have what the edit
            // touched; the edit stays, it just cannot be undone.
            reportWarning('board.history', { caught: error, details: { path } });
            forget(path);
          }
        }),
      undo: (path: string) => step(path, 'undo'),
      redo: (path: string) => step(path, 'redo'),
    };
  }, [mutateAsync, queryClient, sessionId]);
}
