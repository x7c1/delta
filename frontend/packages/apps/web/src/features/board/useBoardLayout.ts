import { useEffect, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board } from '@delta/wire-gen';
import { drawingBounds, layout, type BoardLayout, type Rect } from './layout';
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
 * little. A reload forgets it and lays every board out afresh.
 */
const layoutMemory = new Map<string, BoardLayout>();

/** Forget every remembered layout. For tests, which share one module. */
export function forgetBoardLayouts(): void {
  layoutMemory.clear();
}

/** What {@link useBoardLayout} has for the board it is given. */
export type BoardLayoutState =
  | { status: 'pending' }
  | { status: 'placed'; placed: PlacedBoard }
  | { status: 'failed'; message: string };

/**
 * Measure and lay out `board` (the board at `path` in `sessionId`) whenever it
 * changes, starting from the board's remembered layout. Measuring uses the
 * pane's font, `fontFamily`.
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
    layout(board, sizes, layoutMemory.get(key) ?? null).then(
      (result) => {
        if (cancelled) {
          return;
        }
        layoutMemory.set(key, result);
        setState({
          key,
          value: {
            status: 'placed',
            placed: {
              board,
              measured,
              layout: result,
              bounds: drawingBounds(result, labelSizes),
            },
          },
        });
      },
      (error: unknown) => {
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
      },
    );
    return () => {
      cancelled = true;
    };
  }, [board, fontFamily, key, path]);

  // A layout computed for another board is not this one's.
  return state.key === key ? state.value : { status: 'pending' };
}
