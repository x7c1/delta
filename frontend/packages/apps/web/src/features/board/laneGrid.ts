import type { Board } from '@delta/wire-gen';
import type { Point, Rect, Size } from './geometry';
import { cellsOf, placeInRows, type BoardSizes } from './laneCells';
import { placeColumns } from './laneColumns';
import { linksOf, spreadEnds } from './laneLinks';
import { gapLines, placeRows } from './laneRows';
import { loopRoutes } from './loops';

/**
 * The grid the nodes in lanes stand on: lanes are its columns, steps its rows
 * (see `stepsOf`), and edges run orthogonally between them.
 *
 * An edge leaves a node at its bottom and enters one at its top. It runs
 * across in the gaps between rows, and down in the gutters between lanes, or
 * straight down a lane where the lane has no node on the rows it passes. So no
 * edge meets a node but its own ends. Lines that could run along one another
 * are given places apart: those down a lane by `freePlace`, those in a gap or
 * a gutter by `assignTracks`.
 *
 * An edge from a node to itself is apart from all of these: it is a loop beside
 * the node (see `loopsOf`), whose lane is widened to hold it and its label.
 *
 * An edge with only one end in a lane is routed to the grid's border, at the
 * top when it comes in and at the bottom when it goes out.
 *
 * Gap `g` is the one above row `g`; the last is below every row. Gutter `i` is
 * the one left of lane `i`; the last is right of every lane.
 *
 * The work is split by what it decides: `laneCells.ts` stands the nodes on
 * their lanes and steps, `laneLinks.ts` chooses the lines each edge runs
 * along, `laneColumns.ts` sets the lanes and gutters side by side, and
 * `laneRows.ts` the rows and gaps one below another. This module puts their
 * answers together into the routes. `laneOrder.ts` then settles the order of the
 * nodes on one step, and `laneRoom.ts` makes gaps higher where a label still
 * has no place.
 */

export type { BoardSizes } from './laneCells';
export { LANE_GAP } from './laneColumns';
export { LANE_HEADER } from './laneRows';

/** The grid laid out, its top left corner at 0, 0. */
export interface LaneGrid extends Size {
  nodes: Map<string, Rect>;
  /** The step each of those nodes stands on. */
  steps: Map<string, number>;
  /** Each edge's route, or the part inside the grid of one that crosses its border. */
  edges: Map<string, Point[]>;
  /** The edges that cross the border: at which side, and how far along it. */
  crossings: Map<string, { side: 'top' | 'bottom'; x: number }>;
  /** Each lane's band. */
  lanes: Map<string, Rect>;
}

/** Lay out the nodes of `board` that are in a lane, and their edges. */
export function layoutGrid(board: Board, sizes: BoardSizes): LaneGrid {
  const cells = cellsOf(board, sizes);
  const rows = Math.max(-1, ...[...cells.values()].map((cell) => cell.step)) + 1;
  const links = linksOf(board, cells, rows, sizes);
  const columns = placeInRows(board, cells, links, sizes);
  spreadEnds(links);

  const x = placeColumns(columns, links);
  const { lines, linesOf } = gapLines(links, x);
  const y = placeRows(cells, rows, lines, links);

  const nodes = new Map(
    [...cells.values()].map((cell) => [
      cell.id,
      {
        x: x.ofCell(cell) - cell.width / 2,
        y: y.rowTop[cell.step] + (y.rowHeight[cell.step] - cell.height) / 2,
        width: cell.width,
        height: cell.height,
      },
    ]),
  );
  const edges = new Map<string, Point[]>();
  const crossings: LaneGrid['crossings'] = new Map();
  for (const link of links) {
    const { id, source, target } = link;
    const from = source && nodes.get(source.id);
    const to = target && nodes.get(target.id);
    const start = link.leave ? x.ofLine(link.leave) : x.ofGutter(link.gutter);
    const end = link.enter ? x.ofLine(link.enter) : x.ofEnd(link);
    edges.set(
      id,
      tidy([
        { x: start, y: from ? from.y + from.height : 0 },
        ...(linesOf.get(link) ?? []).flatMap((line) => [
          { x: line.start, y: y.ofLine(line) },
          { x: line.end, y: y.ofLine(line) },
        ]),
        { x: end, y: to ? to.y : y.height },
      ]),
    );
    if (source === undefined) {
      crossings.set(id, { side: 'top', x: start });
    } else if (target === undefined) {
      crossings.set(id, { side: 'bottom', x: end });
    }
  }
  for (const { id, loops, loopSide } of cells.values()) {
    for (const [loop, route] of loopRoutes(nodes.get(id) as Rect, loops, loopSide)) {
      edges.set(loop, route);
    }
  }
  const lanes = new Map(
    board.lanes.map((lane, index) => [
      lane.id,
      {
        x: x.bands[index].left,
        y: 0,
        width: x.bands[index].right - x.bands[index].left,
        height: y.height,
      },
    ]),
  );
  const steps = new Map([...cells.values()].map(({ id, step }) => [id, step]));
  return { nodes, steps, edges, crossings, lanes, width: x.width, height: y.height };
}

/** `points` without those repeated or in the middle of a straight run. */
export function tidy(points: readonly Point[]): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (last !== undefined && last.x === point.x && last.y === point.y) {
      continue;
    }
    const before = kept.at(-2);
    if (
      last !== undefined &&
      before !== undefined &&
      ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    ) {
      kept.pop();
    }
    kept.push(point);
  }
  return kept;
}
