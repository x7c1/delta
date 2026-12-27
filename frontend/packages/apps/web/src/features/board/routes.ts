import type { Point } from './geometry';
import type { GraphEdge, PlacedGraph } from './graph';
import { pieceLength, segmentsOf, unshared } from './pieces';
import { straightenJogs } from './straighten';

/** Corrections to the routes ELK gives on a board with lanes or groups. */

/** Coordinates that differ by less than this are the same, but for rounding, px. */
export const ROUNDING = 1e-3;

/**
 * The routes of `placed` with the jogs at their ends straightened (see
 * {@link straightenJogs}), but for those at a port, which stays where it is,
 * and those whose straightening would put the route on another.
 */
export function straightened(
  placed: PlacedGraph,
  edges: readonly GraphEdge[],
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
export function squared(points: readonly Point[]): Point[] {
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
