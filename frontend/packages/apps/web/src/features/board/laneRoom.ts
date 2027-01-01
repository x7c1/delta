import { goodLabelPlaces } from './edgeLabels';
import type { Rect, Size } from './geometry';
import type { BoardSizes } from './laneCells';
import type { LaneGrid } from './laneGrid';
import {
  LABEL_CLEARANCE,
  LABEL_GAP,
  LABEL_LEAD,
  LABEL_SIDE_BY_SIDE,
  LABEL_STEP,
  type LabelPlace,
} from './labelPlaces';
import { segmentsOf } from './pieces';

/**
 * Room for the labels of a lane grid (see `laneGrid.ts`) that have no good
 * place on it as it is: gaps between its rows are made higher, each just where
 * a label needs it. `laneRows.ts` already keeps every gap high enough for one
 * label, so this is for a line that others crowd: of three edges that leave one
 * node, say, the outer two turning off to either side leave no place on the
 * middle one, nor beside it, until there is height for a label below their turns.
 */

/** How many higher gaps to try at most: it bounds the time a very large board takes. */
const MAX_TRIES = 40;

/** More height for a grid: all that is at `at` or below it moves down by `by`, px. */
interface Stretch {
  at: number;
  by: number;
}

/**
 * `grid` with the gaps higher that crowded labels need higher (see
 * `goodLabelPlaces`): the same grid when none is crowded, or when more height
 * gives none of them a place. Nothing moves sideways. Of the stretches that give
 * a label a place, it takes the least that gives it one on its line, or, when
 * none does, one beside it.
 *
 * An edge that leaves the grid is passed over: the layout around the grid keeps
 * room for its label.
 */
export function withLabelRoom(grid: LaneGrid, sizes: BoardSizes): LaneGrid {
  const labels = new Map(
    [...sizes.edgeLabels].filter(([id]) => grid.edges.has(id) && !grid.crossings.has(id)),
  );
  const placedOn = (on: LaneGrid, placed: ReadonlyMap<string, Size> = labels) => ({
    grid: on,
    ...goodLabelPlaces(on.edges, placed, { nodes: on.nodes, lanes: on.lanes, groups: new Map() }),
  });
  let best = placedOn(grid);
  let tries = 0;
  for (const id of best.crowded.keys()) {
    if (tries === MAX_TRIES) {
      break;
    }
    if (!best.crowded.has(id)) {
      continue;
    }
    const size = labels.get(id) as Size;
    const alone = new Map([[id, size]]);
    let found: typeof best | undefined;
    for (const stretch of stretchesFor(best, id, size)) {
      if (tries === MAX_TRIES) {
        break;
      }
      const higherGrid = stretched(best.grid, stretch);
      // Cheaper to check first: it has no place there even with no other label on the grid.
      if (placedOn(higherGrid, alone).crowded.has(id)) {
        continue;
      }
      tries += 1;
      const higher = placedOn(higherGrid);
      const place = higher.places.get(id);
      if (place !== undefined && higher.crowded.size < best.crowded.size) {
        found ??= higher;
        if (!place.isBeside) {
          found = higher;
          break;
        }
      }
    }
    best = found ?? best;
  }
  return best.grid;
}

/** Something a label on a line down keeps `clear` of, above it or below it, px. */
interface Obstacle {
  top: number;
  bottom: number;
  clear: number;
}

/**
 * The stretches that could make room for a label of `size` on a line down of
 * the edge `id`, the least first: one for each space along the line that is too
 * low for it. The spaces are worked out twice, with the other labels in the way
 * and without them, since those may move when there is more height.
 */
function stretchesFor(
  { grid, places }: { grid: LaneGrid; places: ReadonlyMap<string, LabelPlace> },
  id: string,
  size: Size,
): Stretch[] {
  const gaps = gapsOf(grid);
  const across = [...grid.edges]
    .filter(([other]) => other !== id)
    .flatMap(([, points]) => segmentsOf(points))
    .filter(({ from, to }) => from.y === to.y)
    .map(({ from, to }) => ({
      x: Math.min(from.x, to.x),
      y: from.y,
      width: Math.abs(from.x - to.x),
      height: 0,
    }));
  const boxes = [...places.values()].map(({ box }) => box);
  return segmentsOf(grid.edges.get(id) ?? [])
    .filter(({ from, to }) => from.x === to.x)
    .flatMap(({ from, to }) => {
      const [top, bottom] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
      const inTheWay = (rects: readonly Rect[], beside: number, clear: number): Obstacle[] =>
        rects
          .filter(
            ({ x, y, width, height }) =>
              y + height > top &&
              y < bottom &&
              x < from.x + size.width / 2 + beside &&
              x + width > from.x - size.width / 2 - beside,
          )
          .map(({ y, height }) => ({ top: y, bottom: y + height, clear }));
      const ends = [top, bottom].map((y) => ({ top: y, bottom: y, clear: LABEL_LEAD }));
      const lines = [...ends, ...inTheWay(across, LABEL_CLEARANCE, LABEL_CLEARANCE)];
      const labels = inTheWay(boxes, LABEL_SIDE_BY_SIDE, LABEL_GAP);
      return [
        ...stretchesBetween(lines, size, gaps),
        ...(labels.length === 0 ? [] : stretchesBetween([...lines, ...labels], size, gaps)),
      ];
    })
    .sort((a, b) => a.by - b.by);
}

/** A stretch for each space between two of `obstacles` that is too low for a label of `size`. */
function stretchesBetween(
  obstacles: readonly Obstacle[],
  size: Size,
  gaps: readonly { top: number; bottom: number }[],
): Stretch[] {
  const inOrder = [...obstacles].sort((a, b) => a.top - b.top);
  let above = inOrder[0];
  return inOrder.slice(1).flatMap((below): Stretch[] => {
    const [top, bottom] = [above.bottom, below.top];
    // The places tried for a label are some way apart, so one may be just missed.
    const by = above.clear + size.height + LABEL_STEP + below.clear - (bottom - top);
    if (below.bottom >= above.bottom) {
      above = below;
    }
    const gap = gaps.find((gap) => gap.top < bottom && gap.bottom > top);
    return bottom < top || by <= 0 || gap === undefined
      ? []
      : [{ at: (Math.max(gap.top, top) + Math.min(gap.bottom, bottom)) / 2, by }];
  });
}

/** The gaps between the rows of `grid`, where it can be cut across without cutting a node. */
function gapsOf(grid: LaneGrid): { top: number; bottom: number }[] {
  const rows = new Map<number, { top: number; bottom: number }>();
  for (const [id, { y, height }] of grid.nodes) {
    const step = grid.steps.get(id) ?? 0;
    const row = rows.get(step) ?? { top: Infinity, bottom: -Infinity };
    rows.set(step, { top: Math.min(row.top, y), bottom: Math.max(row.bottom, y + height) });
  }
  const inOrder = [...rows.values()].sort((a, b) => a.top - b.top);
  return inOrder
    .slice(1)
    .map((row, index) => ({ top: inOrder[index].bottom, bottom: row.top }));
}

function stretched(grid: LaneGrid, { at, by }: Stretch): LaneGrid {
  const down = <T extends { y: number }>(item: T): T =>
    item.y < at ? item : { ...item, y: item.y + by };
  return {
    ...grid,
    nodes: new Map([...grid.nodes].map(([id, rect]) => [id, down(rect)])),
    edges: new Map([...grid.edges].map(([id, points]) => [id, points.map(down)])),
    lanes: new Map(
      [...grid.lanes].map(([id, lane]): [string, Rect] => [id, { ...lane, height: lane.height + by }]),
    ),
    height: grid.height + by,
  };
}
