import { useEffect, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import {
  fetchKeptLayout,
  forgetPendingLayoutSaves,
  scheduleLayoutSave,
} from './keptLayouts';
import {
  drawingBounds,
  layout,
  placeLabels,
  samePicture,
  type BoardLayout,
  type Rect,
} from './layout';
import {
  createTextMeasurer,
  measureEdgeLabel,
  measureNode,
  type MeasuredNode,
} from './measure';

/** A board with every node measured and the whole of it laid out. */
export interface PlacedBoard {
  board: Board;
  measured: ReadonlyMap<string, MeasuredNode>;
  layout: BoardLayout;
  /** Each labelled edge's label box, by edge id (see `placeLabels`). */
  labels: ReadonlyMap<string, Rect>;
  /**
   * What the whole drawing covers, edge routes and labels included: what the
   * view fits. `null` for an empty board.
   */
  bounds: Rect | null;
}

/** Where a laid-out board's last layout is remembered. */
function memoryKey(sessionId: SessionId, path: string): string {
  return `${sessionId}\u0000${path}`;
}

/**
 * The last layout of each board, by session and board path, for the page's
 * life: the next layout of the same board starts from it, so an update moves
 * little. It is the first source within a page; only a board it has nothing
 * for starts from the layout Delta kept of it (see `keptLayouts`), so a reload
 * draws the picture the reader last saw.
 */
const layoutMemory = new Map<string, BoardLayout>();

/**
 * Forget every remembered layout, and drop the saves still waiting. For
 * tests, which share one module.
 */
export function forgetBoardLayouts(): void {
  layoutMemory.clear();
  forgetPendingLayoutSaves();
}

/** What {@link useBoardLayout} has for the board it is given. */
export type BoardLayoutState =
  | { status: 'pending' }
  | { status: 'placed'; placed: PlacedBoard }
  | { status: 'failed'; message: string };

/**
 * Measure and lay out `board` (the board at `path` in `sessionId`) whenever it
 * changes, starting from the board's remembered layout — or, when the page
 * remembers none, from the one Delta kept, waited for briefly. A run that
 * changed the picture is saved for the next reload. Measuring uses the pane's
 * font, `fontFamily`.
 *
 * Runs again only when `board` is a different object: a revalidation that
 * found the board unchanged keeps the same object (see `useSessionBoardQuery`),
 * so it lays nothing out. While a new layout is computed, the last one for the
 * same board stays on screen.
 */
export function useBoardLayout(
  sessionId: SessionId,
  path: string,
  board: Board | undefined,
  fontFamily: string,
): BoardLayoutState {
  const client = useApiClient();
  const key = memoryKey(sessionId, path);
  const [state, setState] = useState<{
    key: string;
    value: BoardLayoutState;
  }>({ key, value: { status: 'pending' } });

  useEffect(() => {
    if (board === undefined) {
      return;
    }
    let cancelled = false;
    const measure = createTextMeasurer(fontFamily);
    const measured = new Map(
      board.nodes.map((node) => [node.id, measureNode(node, measure)]),
    );
    const sizes = new Map(
      [...measured].map(([id, node]) => [id, node.size]),
    );
    const labelSizes = new Map(
      board.edges.flatMap((edge) =>
        edge.label === null
          ? []
          : [[edge.id, measureEdgeLabel(edge.label, measure)] as const],
      ),
    );
    const remembered = layoutMemory.get(key);
    const previous =
      remembered === undefined
        ? fetchKeptLayout(client, board.id)
        : Promise.resolve(remembered);
    previous
      .then(async (from) => {
        if (cancelled) {
          return;
        }
        const result = await layout(board, sizes, from);
        if (cancelled) {
          return;
        }
        layoutMemory.set(key, result);
        const labels = placeLabels(result.edges, labelSizes);
        if (!samePicture(from, result)) {
          scheduleLayoutSave(client, board.id, result);
        }
        setState({
          key,
          value: {
            status: 'placed',
            placed: {
              board,
              measured,
              layout: result,
              labels,
              bounds: drawingBounds(result, labels),
            },
          },
        });
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        console.error('could not lay the board out', path, error);
        setState({
          key,
          value: {
            status: 'failed',
            message: error instanceof Error ? error.message : String(error),
          },
        });
      });
    return () => {
      cancelled = true;
    };
  }, [board, client, fontFamily, key, path]);

  // A layout computed for another board is not this one's.
  return state.key === key ? state.value : { status: 'pending' };
}
