import type { Point, Rect, Size } from './geometry';
import { LABEL_CLEARANCE } from './labelPlaces';

/**
 * Edges from a node to itself. Each is a small loop beside its node, no higher
 * than the node, with its label beyond it. A layout keeps the room for them
 * ({@link reachOf}) and draws them itself ({@link loopRoutes}).
 */

/** The side of its node a loop is on. */
export type LoopSide = 'left' | 'right';

/** An edge from a node to itself. */
export interface Loop {
  id: string;
  /** How far from the node it runs, px. */
  out: number;
  /** How far from the node it and its label reach, px. */
  reach: number;
}

/**
 * How far a loop runs from its node, or from the label of the loop within it,
 * px: far enough that the line coming back into the node shows beyond its
 * arrowhead (`ARROW_LENGTH` in `drawing.ts`), so the loop reads as an arrow.
 */
const LOOP_OUT = 16;

/** The loops of one node, the innermost first: each runs round those before it and their labels. */
export function loopsOf(edges: readonly { id: string; label: Size | undefined }[]): Loop[] {
  let reach = 0;
  return edges.map(({ id, label }) => {
    const out = reach + LOOP_OUT;
    reach = label === undefined ? out : out + LABEL_CLEARANCE + label.width;
    return { id, out, reach };
  });
}

/** How far from their node `loops` and their labels reach, px. */
export function reachOf(loops: readonly Loop[]): number {
  return loops.at(-1)?.reach ?? 0;
}

/**
 * The routes of `loops` on the node at `rect`. Each leaves low on `side` and
 * comes back in above, against the way the board runs, so that it reads as
 * going back.
 */
export function loopRoutes(
  rect: Rect,
  loops: readonly Loop[],
  side: LoopSide,
): [string, Point[]][] {
  const apart = rect.height / (2 * loops.length + 1);
  const from = side === 'left' ? rect.x : rect.x + rect.width;
  return loops.map(({ id, out }, index) => {
    const inset = apart * (loops.length - index);
    const [above, below] = [rect.y + inset, rect.y + rect.height - inset];
    const x = side === 'left' ? from - out : from + out;
    return [
      id,
      [
        { x: from, y: below },
        { x, y: below },
        { x, y: above },
        { x: from, y: above },
      ],
    ];
  });
}
