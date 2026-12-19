import type { Board } from '@delta/wire-gen';
import type { BoardLayout, Rect } from './layout';

/**
 * Where each board's removed nodes were last placed, by the board's memory
 * key (see `useBoardLayout`), for the page's life. A node that comes back
 * under its old id — an undone removal — is seeded there, so the layout puts
 * it back where it was rather than below the picture. Neither the remembered
 * layout nor the one Delta keeps across reloads holds these.
 */

/** How many removed nodes are remembered per board; older ones are forgotten. */
const KEPT_PER_BOARD = 200;

const gone = new Map<string, Map<string, Rect>>();

/**
 * Remember where the nodes `before` placed and `after` does not were, and
 * forget those `after` places again.
 */
export function noteGoneNodes(
  key: string,
  before: BoardLayout | null,
  after: BoardLayout,
): void {
  const kept = gone.get(key) ?? new Map<string, Rect>();
  for (const id of after.nodes.keys()) {
    kept.delete(id);
  }
  for (const [id, rect] of before?.nodes ?? []) {
    if (!after.nodes.has(id)) {
      // Re-inserted, so the newest is last and the oldest goes first.
      kept.delete(id);
      kept.set(id, rect);
    }
  }
  for (const id of kept.keys()) {
    if (kept.size <= KEPT_PER_BOARD) {
      break;
    }
    kept.delete(id);
  }
  if (kept.size === 0) {
    gone.delete(key);
  } else {
    gone.set(key, kept);
  }
}

/** Remember where the nodes `ids` names were in `placed`, as they leave it. */
export function noteNodesGone(
  key: string,
  placed: BoardLayout,
  ids: ReadonlySet<string>,
): void {
  noteGoneNodes(key, placed, {
    nodes: new Map([...placed.nodes].filter(([id]) => !ids.has(id))),
    edges: placed.edges,
  });
}

/**
 * `start` with each node of `board` it lacks and that was removed from the
 * board before put where it last was: what the next layout is seeded with.
 * `null` (a layout from scratch) stays `null`.
 */
export function withGoneNodes(
  key: string,
  start: BoardLayout | null,
  board: Board,
): BoardLayout | null {
  const kept = gone.get(key);
  if (start === null || kept === undefined) {
    return start;
  }
  const back = board.nodes.flatMap((node) => {
    const rect = kept.get(node.id);
    return rect === undefined || start.nodes.has(node.id) ? [] : [[node.id, rect] as const];
  });
  if (back.length === 0) {
    return start;
  }
  return { nodes: new Map([...start.nodes, ...back]), edges: start.edges };
}

/** Forget every removed node. For tests, which share one module. */
export function forgetGoneNodes(): void {
  gone.clear();
}
