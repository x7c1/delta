import type { Board } from '@delta/wire-gen';
import type { Point, Rect, Size } from './geometry';
import type { Graph, PlacedGraph, Port } from './graph';
import { tidy, type BoardSizes, type LaneRect } from './laneGrid';
import { layoutUncrossedGrid } from './laneOrder';
import { pieceLength, segmentsOf, unshared } from './pieces';
import { straightenJogs } from './straighten';

/** The id the grid has as a node of the graph around it, apart from board ids by its NUL. */
const GRID_ID = '\u0000lanes';

/** The space between the grid and the rest of the board where no edge joins them, px. */
const BESIDE_GAP = 64;

/** Coordinates that differ by less than this are the same, but for rounding, px. */
const ROUNDING = 1e-3;

function portId(edge: string): string {
  return `\u0000port:${edge}`;
}

/** A board with lanes laid out: what `BoardLayout` holds, before it is shifted. */
export interface PlacedLanes extends PlacedGraph {
  lanes: Map<string, LaneRect>;
}

/**
 * Lay out a board that has lanes. The nodes in a lane go on a grid (see
 * `layoutUncrossedGrid`). The rest of the board, when there is any, is laid out by
 * `placeAround`, which sees the grid as one node, with a fixed port for each
 * edge that crosses its border; the parts of such an edge inside and outside
 * the grid meet at its port. Where no edge crosses the border, the rest is laid
 * out alone and the grid stands to its right, so a lane that is added or
 * renamed widens the grid away from the rest and moves none of the rest.
 * `placeAround` is also given the size of the largest label on the edges it
 * routes, to leave room for.
 */
export async function layoutWithLanes(
  board: Board,
  sizes: BoardSizes,
  placeAround: (graph: Graph, label: Size | null) => Promise<PlacedGraph>,
): Promise<PlacedLanes> {
  const grid = layoutUncrossedGrid(board, sizes);
  const free = board.nodes.filter((node) => !grid.nodes.has(node.id));
  if (free.length === 0) {
    return grid;
  }
  const outer = board.edges.filter(
    (edge) => !grid.edges.has(edge.id) || grid.crossings.has(edge.id),
  );
  const ports = [...grid.crossings].map(([id, at]): Port => ({ id: portId(id), ...at }));
  const placed = await placeAround(
    {
      nodes: [
        ...free.map((node) => ({
          id: node.id,
          ...(sizes.nodes.get(node.id) ?? { width: 0, height: 0 }),
        })),
        ...(ports.length === 0
          ? []
          : [{ id: GRID_ID, width: grid.width, height: grid.height, ports }]),
      ],
      edges: outer.map((edge) => ({
        id: edge.id,
        from: grid.nodes.has(edge.from) ? portId(edge.id) : edge.from,
        to: grid.nodes.has(edge.to) ? portId(edge.id) : edge.to,
      })),
    },
    largest(outer.flatMap((edge) => sizes.edgeLabels.get(edge.id) ?? [])),
  );
  const routes = straightened(placed, outer);

  const at = placed.nodes.get(GRID_ID) ?? besideAll(placed.nodes, routes);
  const move = <T extends Point>(item: T): T => ({ ...item, x: item.x + at.x, y: item.y + at.y });
  const nodes = new Map<string, Rect>();
  for (const { id } of board.nodes) {
    const inside = grid.nodes.get(id);
    const rect = inside === undefined ? placed.nodes.get(id) : move(inside);
    if (rect !== undefined) {
      nodes.set(id, rect);
    }
  }
  const edges = new Map<string, Point[]>();
  for (const { id } of board.edges) {
    const inside = grid.edges.get(id)?.map(move);
    const outside = routes.get(id);
    if (inside === undefined || outside === undefined) {
      edges.set(id, inside ?? outside ?? []);
    } else if (grid.crossings.get(id)?.side === 'top') {
      edges.set(id, tidy([...endingOn(outside, inside[0]), ...inside]));
    } else {
      const end = inside[inside.length - 1];
      edges.set(id, tidy([...inside, ...endingOn([...outside].reverse(), end).reverse()]));
    }
  }
  return {
    nodes,
    edges,
    lanes: new Map(
      [...grid.lanes].map(([id, lane]) => [
        id,
        { ...move(lane), column: { ...lane.column, x: lane.column.x + at.x } },
      ]),
    ),
  };
}

/** Where the grid goes to the right of all that is placed, level with its top. */
function besideAll(
  nodes: ReadonlyMap<string, Rect>,
  routes: ReadonlyMap<string, readonly Point[]>,
): Point {
  const rects = [...nodes.values()];
  const points = [...routes.values()].flat();
  return {
    x: Math.max(...rects.map((rect) => rect.x + rect.width), ...points.map(({ x }) => x)) + BESIDE_GAP,
    y: Math.min(...rects.map((rect) => rect.y), ...points.map(({ y }) => y)),
  };
}

function largest(labels: readonly Size[]): Size | null {
  return labels.length === 0
    ? null
    : {
        width: Math.max(...labels.map((label) => label.width)),
        height: Math.max(...labels.map((label) => label.height)),
      };
}

/**
 * The routes of `placed` with the jogs at their ends straightened (see
 * {@link straightenJogs}), but for those at a port, which stays where it is,
 * and those whose straightening would put the route on another.
 */
function straightened(
  placed: PlacedGraph,
  edges: readonly { id: string; from: string; to: string }[],
): Map<string, Point[]> {
  const ends = new Map(edges.map(({ id, from, to }) => [id, { source: from, target: to }]));
  const routes = new Map([...placed.edges].map(([id, points]) => [id, squared(points)]));
  for (const [id, points] of straightenJogs(placed.nodes, routes, ends)) {
    const others = [...routes].filter(([other]) => other !== id).map(([, other]) => other);
    if (!runsAlong(points, others)) {
      routes.set(id, points);
    }
  }
  return routes;
}

/** `points` with each run that is horizontal or vertical but for rounding made exactly so. */
function squared(points: readonly Point[]): Point[] {
  const kept: Point[] = [];
  for (const { x, y } of points) {
    const last = kept.at(-1) ?? { x, y };
    kept.push({
      x: Math.abs(last.x - x) < ROUNDING ? last.x : x,
      y: Math.abs(last.y - y) < ROUNDING ? last.y : y,
    });
  }
  return kept;
}

/** Whether more than a pixel of `points` lies on one of `others`. */
function runsAlong(points: readonly Point[], others: readonly (readonly Point[])[]): boolean {
  const pieces = others.flatMap(segmentsOf);
  return segmentsOf(points).some((segment) => {
    const free = unshared(segment, pieces).reduce((sum, piece) => sum + pieceLength(piece), 0);
    return pieceLength(segment) - free > 1;
  });
}

/**
 * `route`, which ends at a port, with its last run down moved to end exactly
 * on `port`. ELK's arithmetic and the grid's round differently, which would
 * otherwise leave the run slightly slanted.
 */
function endingOn(route: readonly Point[], port: Point): Point[] {
  const points = [...route];
  for (
    let index = points.length - 1;
    index >= 0 && Math.abs(points[index].x - port.x) < ROUNDING;
    index -= 1
  ) {
    points[index] = { x: port.x, y: points[index].y };
  }
  points[points.length - 1] = port;
  return points;
}
