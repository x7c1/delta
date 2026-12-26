import type { ApiClient } from '@delta/api-client';
import { reportWarning } from '../../reporting/report';
import {
  LAYOUT_ENGINE,
  keptLayout,
  previousFromKept,
  type BoardLayout,
} from './layout';

/**
 * The layouts Delta keeps across reloads (`/api/boards/{board_id}/layout`),
 * by board id: read once when a board is first shown in a page, so its first
 * layout is shifted to where the reader last saw the picture (see `layout`),
 * and written after a layout run that changed the picture. Neither ever shows
 * an error: a board with no usable kept layout is drawn where ELK puts it, and
 * a save that fails leaves the pane working from the page's memory.
 */

/**
 * How long a board waits for its kept layout before it is laid out without
 * one. A later answer is dropped.
 */
export const KEPT_LAYOUT_WAIT_MS = 300;

/** How long a save waits for later layouts of the same board. */
export const LAYOUT_SAVE_DEBOUNCE_MS = 1_000;

/**
 * The kept layout of `boardId` as `previous` for the next layout run, or
 * `null` — no layout is kept, it was written under another engine or is
 * malformed, the request failed, or it did not answer within
 * {@link KEPT_LAYOUT_WAIT_MS}. Never rejects.
 */
export async function fetchKeptLayout(
  client: ApiClient,
  boardId: string,
): Promise<BoardLayout | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), KEPT_LAYOUT_WAIT_MS);
  });
  const kept = client.getBoardLayout(boardId).then(
    (answer) =>
      answer === null ? null : previousFromKept(answer.engine, answer.layout),
    (error: unknown) => {
      reportWarning('board.layout-read', { caught: error, details: { boardId } });
      return null;
    },
  );
  try {
    return await Promise.race([kept, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The save waiting out its debounce, per board id. */
const pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Save `placed` as the kept layout of `boardId` once no other layout of that
 * board has come for {@link LAYOUT_SAVE_DEBOUNCE_MS}, so a burst of updates
 * saves once, with the last layout. A failed save is reported and otherwise
 * ignored.
 */
export function scheduleLayoutSave(
  client: ApiClient,
  boardId: string,
  placed: BoardLayout,
): void {
  clearTimeout(pendingSaves.get(boardId));
  pendingSaves.set(
    boardId,
    setTimeout(() => {
      pendingSaves.delete(boardId);
      client
        .saveBoardLayout(boardId, {
          engine: LAYOUT_ENGINE,
          layout: { nodes: keptLayout(placed).nodes },
        })
        .catch((error: unknown) => {
          reportWarning('board.layout-save', { caught: error, details: { boardId } });
        });
    }, LAYOUT_SAVE_DEBOUNCE_MS),
  );
}

/** Drop every save still waiting. For tests, which share one module. */
export function forgetPendingLayoutSaves(): void {
  for (const timer of pendingSaves.values()) {
    clearTimeout(timer);
  }
  pendingSaves.clear();
}
