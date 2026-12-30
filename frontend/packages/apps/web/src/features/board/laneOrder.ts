import type { Board, BoardNode } from '@delta/wire-gen';
import type { Point } from './geometry';
import { layoutGrid, type BoardSizes, type LaneGrid } from './laneGrid';
import { withLabelRoom } from './laneRoom';
import { segmentsOf } from './pieces';

/**
 * How many other orders to lay out at most. Boards of the size they are read
 * at settle well within it; it bounds the time a very large one takes.
 */
const MAX_TRIES = 100;

/**
 * Lay out the grid (see `layoutGrid`) with the nodes that share a lane and a
 * step in an order whose edges cross less. The board's order stands unless
 * swapping two of them takes a crossing away, so a board with nothing to gain
 * is drawn as it is written. The labels left with no good place are then made
 * room for, which moves nothing across the grid and so crosses no more edges.
 */
export function layoutUncrossedGrid(board: Board, sizes: BoardSizes): LaneGrid {
  return withLabelRoom(leastCrossed(board, sizes), sizes);
}

function leastCrossed(board: Board, sizes: BoardSizes): LaneGrid {
  let nodes = board.nodes;
  let best = layoutGrid(board, sizes);
  let fewest = crossingsOf(best.edges);
  if (fewest === 0) {
    return best;
  }
  const pairs = pairsBeside(board, best);
  let tries = 0;
  for (let improved = true; improved && fewest > 0; ) {
    improved = false;
    for (const [one, other] of pairs) {
      if (tries === MAX_TRIES || fewest === 0) {
        return best;
      }
      tries += 1;
      const swapped = swap(nodes, one, other);
      const grid = layoutGrid({ ...board, nodes: swapped }, sizes);
      const crossings = crossingsOf(grid.edges);
      if (crossings < fewest) {
        [nodes, best, fewest, improved] = [swapped, grid, crossings, true];
      }
    }
  }
  return best;
}

/** Every two nodes that share a lane and a step of `grid`. */
function pairsBeside(board: Board, grid: LaneGrid): [string, string][] {
  const places = new Map<string, string[]>();
  for (const { id, lane } of board.nodes) {
    const step = grid.steps.get(id);
    if (step !== undefined) {
      const key = `${step}/${lane}`;
      places.set(key, [...(places.get(key) ?? []), id]);
    }
  }
  return [...places.values()].flatMap((ids) =>
    ids.flatMap((id, index) => ids.slice(index + 1).map((other): [string, string] => [id, other])),
  );
}

function swap(nodes: readonly BoardNode[], one: string, other: string): BoardNode[] {
  const swapped = [...nodes];
  const [a, b] = [one, other].map((id) => nodes.findIndex((node) => node.id === id));
  [swapped[a], swapped[b]] = [swapped[b], swapped[a]];
  return swapped;
}

/** How many times the routes, which are orthogonal, cross one another. */
export function crossingsOf(edges: ReadonlyMap<string, readonly Point[]>): number {
  const across: { id: string; y: number; min: number; max: number }[] = [];
  const down: { id: string; x: number; min: number; max: number }[] = [];
  for (const [id, points] of edges) {
    for (const { from, to } of segmentsOf(points)) {
      if (from.y === to.y) {
        across.push({ id, y: from.y, min: Math.min(from.x, to.x), max: Math.max(from.x, to.x) });
      } else {
        down.push({ id, x: from.x, min: Math.min(from.y, to.y), max: Math.max(from.y, to.y) });
      }
    }
  }
  let count = 0;
  for (const line of across) {
    for (const other of down) {
      if (
        line.id !== other.id &&
        line.min < other.x &&
        other.x < line.max &&
        other.min < line.y &&
        line.y < other.max
      ) {
        count += 1;
      }
    }
  }
  return count;
}
