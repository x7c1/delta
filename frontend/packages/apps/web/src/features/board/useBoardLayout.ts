import { useEffect, useRef, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { reportError, reportWarning } from '../../reporting/report';
import type { BoardChanges } from './changes';
import { draftItem, withDraft, type BoardDraft } from './draft';
import { placeLabels } from './edgeLabels';
import type { BoardItem } from './items';
import {
  fetchKeptLayout,
  forgetPendingLayoutSaves,
  scheduleLayoutSave,
} from './keptLayouts';
import {
  drawingBounds,
  layout,
  LayoutTimeoutError,
  samePicture,
  withoutNodes,
  type BoardLayout,
  type BoardSizes,
  type Rect,
} from './layout';
import {
  createTextMeasurer,
  measureEdgeLabel,
  measureName,
  measureNode,
  type MeasuredNode,
} from './measure';
import { Removals } from './removals';

/**
 * A board with every node measured and the whole of it laid out. Its `board`
 * is the newest version with what is being removed merged back in.
 */
export interface PlacedBoard {
  board: Board;
  /** The revision of the newest version. */
  revision: string;
  /**
   * The node, lane or group drawn on `board` as a draft (see `withDraft`), or `null`
   * when none is.
   */
  draft: BoardItem | null;
  /**
   * The nodes and edges of `board` that the newest version removed and that
   * stay where they were for a moment (see `Removals`).
   */
  removing: BoardChanges;
  measured: ReadonlyMap<string, MeasuredNode>;
  layout: BoardLayout;
  /** Each labelled edge's label box, by edge id (see `placeLabels`). */
  labels: ReadonlyMap<string, Rect>;
  /**
   * What the whole drawing covers, edge routes, labels, lanes and groups included:
   * what the view fits. `null` for an empty board.
   */
  bounds: Rect | null;
}

/** Where a laid-out board's last layout is remembered. */
function memoryKey(sessionId: SessionId, path: string): string {
  return `${sessionId}\u0000${path}`;
}

/**
 * The last layout of each board, by session and board path, for the page's
 * life: the next layout of the same board is shifted to line up with it (see
 * `layout`), so an update does not move the picture as a whole. It is the
 * first source within a page; only a board it has nothing for lines up with
 * the layout Delta kept of it (see `keptLayouts`), so a reload draws the
 * picture where the reader last saw it.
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
 * Measure and lay out `board` (the board at `path` in `sessionId`, at
 * `revision`) with `draft` drawn on it whenever either changes, lined up with
 * the board's remembered layout — or, when the page remembers none, with the
 * one Delta kept, waited for briefly. A run that changed the picture is saved
 * for the next reload. Measuring uses the pane's font, `fontFamily`.
 *
 * What a new version removed is first kept on the board where it was, marked
 * as `removing`, for `REMOVAL_MS`; the board is then laid out again without
 * it. Neither the saved layout nor, once it has gone, the remembered one keeps
 * it. The first version shown removes nothing in place. A draft is never
 * removed in place: it is there while it is given, and the saved layout never
 * keeps it.
 *
 * Runs again only when `board` is a different object or a removal's time is
 * up: a revalidation that found the board unchanged keeps the same object
 * (see `useSessionBoardQuery`), so it lays nothing out. While a new layout is
 * computed, the last one for the same board stays on screen. While one is on
 * screen, a layout that takes longer than `LAYOUT_TIMEOUT_MS` is given up:
 * the last picture stays, and the next change lays the board out again. The
 * first layout of a board has nothing to keep showing, so it waits.
 */
export function useBoardLayout(
  sessionId: SessionId,
  path: string,
  board: Board | undefined,
  revision: string | undefined,
  draft: BoardDraft | null,
  fontFamily: string,
): BoardLayoutState {
  const client = useApiClient();
  const key = memoryKey(sessionId, path);
  const [state, setState] = useState<{
    key: string;
    value: BoardLayoutState;
  }>({ key, value: { status: 'pending' } });
  // Bumped when a removal's time is up, so the board is laid out again.
  const [expiries, setExpiries] = useState(0);
  // What this board removed and still shows, made by the first run for it.
  const removals = useRef<{ key: string; removals: Removals } | null>(null);
  // The board last placed for `key`, what is being removed included.
  const shown = useRef<{ key: string; placed: PlacedBoard } | null>(null);

  useEffect(() => {
    if (board === undefined || revision === undefined) {
      return;
    }
    if (removals.current?.key !== key) {
      removals.current?.removals.dispose();
      removals.current = {
        key,
        removals: new Removals(() => setExpiries((count) => count + 1)),
      };
    }
    const previous = shown.current?.key === key ? shown.current.placed : null;
    const taken = removals.current.removals.take(board, previous?.board ?? null);
    const removing = taken.removing;
    const merged = withDraft(taken.board, draft);
    const drawn = merged === taken.board || draft === null ? null : draftItem(draft);
    // Neither what is being removed nor the draft is kept across reloads.
    const unkept =
      drawn?.kind === 'node' ? new Set([...removing.nodes, drawn.id]) : removing.nodes;
    let cancelled = false;
    const measure = createTextMeasurer(fontFamily);
    const measured = new Map(
      merged.nodes.map((node) => [node.id, measureNode(node, measure)]),
    );
    const labelSizes = new Map(
      merged.edges.flatMap((edge) =>
        edge.label === null
          ? []
          : [[edge.id, measureEdgeLabel(edge.label, measure)] as const],
      ),
    );
    const sizes: BoardSizes = {
      nodes: new Map([...measured].map(([id, node]) => [id, node.size])),
      edgeLabels: labelSizes,
      laneNames: new Map(
        merged.lanes.map((lane) => [lane.id, measureName(lane.label, measure)]),
      ),
      groupNames: new Map(
        merged.groups.map((group) => [group.id, measureName(group.label, measure)]),
      ),
    };
    const remembered = layoutMemory.get(key);
    const from =
      remembered === undefined
        ? fetchKeptLayout(client, board.id)
        : Promise.resolve(remembered);
    from
      .then(async (start) => {
        if (cancelled) {
          return;
        }
        const result = await layout(merged, sizes, start, {
          timeLimit: previous !== null,
        });
        if (cancelled) {
          return;
        }
        // Kept with what is being removed, so the next run lines up with it
        // while it is; the run after it has gone forgets it.
        layoutMemory.set(key, result);
        const labels = placeLabels(result.edges, labelSizes, result);
        if (!samePicture(start, result)) {
          scheduleLayoutSave(client, board.id, withoutNodes(result, unkept));
        }
        const placed: PlacedBoard = {
          board: merged,
          revision,
          draft: drawn,
          removing,
          measured,
          layout: result,
          labels,
          bounds: drawingBounds(result, labels),
        };
        shown.current = { key, placed };
        setState({ key, value: { status: 'placed', placed } });
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof LayoutTimeoutError) {
          // The previous picture stays on screen.
          reportWarning('board.layout-timeout', {
            caught: error,
            details: {
              path,
              nodes: merged.nodes.length,
              edges: merged.edges.length,
            },
          });
          return;
        }
        reportError('board.layout', { caught: error, details: { path } });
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
  }, [board, client, draft, expiries, fontFamily, key, path, revision]);

  // A board no longer shown removes nothing more, and its remembered layout
  // keeps nothing of what was being removed.
  useEffect(
    () => () => {
      removals.current?.removals.dispose();
      removals.current = null;
      const last = shown.current;
      if (last !== null) {
        const remembered = layoutMemory.get(last.key);
        if (remembered !== undefined) {
          layoutMemory.set(last.key, withoutNodes(remembered, last.placed.removing.nodes));
        }
      }
    },
    [],
  );

  // A layout computed for another board is not this one's.
  return state.key === key ? state.value : { status: 'pending' };
}
