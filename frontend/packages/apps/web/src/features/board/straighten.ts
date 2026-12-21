import type { Point, Rect } from './geometry';

/**
 * Straightening the small jogs ELK leaves at the ends of edge routes.
 *
 * Laid out from a previous layout, ELK keeps every node where it was, but it
 * still spreads the points where edges meet a node along the node's side. An
 * edge's start on one node and its end on the next layer can then sit a few
 * pixels apart across the layers, and the orthogonal router fills the
 * difference with a small horizontal jog: a straight edge drawn with a kink.
 * {@link straightenJogs} slides such an endpoint along its node's side so the
 * route runs straight there. It never moves a node.
 */

/** A jog narrower than this, in pixels, is straightened. */
const JOG_LIMIT = 8;

/** How close to either end of a node's side a moved endpoint may come, px. */
const SIDE_MARGIN = 8;

/** Coordinates closer than this count as equal. */
const EPSILON = 1e-6;

/** How close two endpoints on one side may be before they count as one, px. */
const ENDPOINT_TOLERANCE = 1;

/** The nodes an edge runs between, by node id. */
export interface EdgeEnds {
  source: string;
  target: string;
}

/**
 * `edges` with each small jog at either end of a route removed: where the
 * route's first bend is a horizontal jog narrower than {@link JOG_LIMIT}
 * between two vertical runs, its start point is slid along the side of its
 * source node to line up with the run after the jog, and the jog is dropped;
 * the same for the last bend and the target node.
 *
 * An endpoint is moved only along a top or bottom side of its node, and only
 * to where it stays at least {@link SIDE_MARGIN} inside both ends of that
 * side. A route is left as it was at that end when the moved endpoint would
 * land on another edge's endpoint on the same side, or when the straightened
 * run would cross a node. `nodes` is never changed. Routes are corrected in
 * the order of `edges`, each against the routes already corrected.
 */
export function straightenJogs(
  nodes: ReadonlyMap<string, Rect>,
  edges: ReadonlyMap<string, readonly Point[]>,
  ends: ReadonlyMap<string, EdgeEnds>,
): Map<string, Point[]> {
  const result = new Map<string, Point[]>(
    [...edges].map(([id, points]) => [id, [...points]]),
  );
  for (const id of result.keys()) {
    const edgeEnds = ends.get(id);
    if (edgeEnds === undefined) {
      continue;
    }
    const startNode = nodes.get(edgeEnds.source);
    if (startNode !== undefined) {
      const route = result.get(id) ?? [];
      const straightened = straightenStart(route, startNode, id, nodes, result);
      result.set(id, straightened ?? route);
    }
    const endNode = nodes.get(edgeEnds.target);
    if (endNode !== undefined) {
      const route = result.get(id) ?? [];
      const reversed = [...route].reverse();
      const straightened = straightenStart(reversed, endNode, id, nodes, result);
      result.set(id, straightened === null ? route : straightened.reverse());
    }
  }
  return result;
}

/**
 * `route` with the jog at its start removed, its first point slid along the
 * side of `node`; `null` where there is no such jog or it cannot be removed.
 */
function straightenStart(
  route: readonly Point[],
  node: Rect,
  id: string,
  nodes: ReadonlyMap<string, Rect>,
  routes: ReadonlyMap<string, readonly Point[]>,
): Point[] | null {
  if (route.length < 4) {
    return null;
  }
  const [start, bend, back, next] = route;
  const width = Math.abs(back.x - bend.x);
  if (
    !same(start.x, bend.x) ||
    !same(bend.y, back.y) ||
    !same(back.x, next.x) ||
    width < EPSILON ||
    width >= JOG_LIMIT
  ) {
    return null;
  }
  // The endpoint must sit on the top or bottom side of its node, and stay on
  // it, clear of the side's ends.
  const onSide = same(start.y, node.y) || same(start.y, node.y + node.height);
  const x = back.x;
  if (
    !onSide ||
    start.x < node.x - EPSILON ||
    start.x > node.x + node.width + EPSILON ||
    x < node.x + SIDE_MARGIN ||
    x > node.x + node.width - SIDE_MARGIN
  ) {
    return null;
  }
  const moved: Point = { x, y: start.y };
  if (landsOnAnotherEndpoint(moved, id, routes)) {
    return null;
  }
  // The straight run now goes from the moved endpoint to `next`.
  if ([...nodes.values()].some((rect) => crossesVertically(x, moved.y, next.y, rect))) {
    return null;
  }
  return [moved, ...route.slice(3)];
}

/** Whether another route than `id`'s starts or ends at `point`. */
function landsOnAnotherEndpoint(
  point: Point,
  id: string,
  routes: ReadonlyMap<string, readonly Point[]>,
): boolean {
  for (const [other, points] of routes) {
    if (other === id || points.length === 0) {
      continue;
    }
    for (const end of [points[0], points[points.length - 1]]) {
      if (
        same(end.y, point.y) &&
        Math.abs(end.x - point.x) < ENDPOINT_TOLERANCE
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether the vertical run at `x` from `y1` to `y2` passes through the inside
 * of `rect`. A run that only touches its border, as one ending on a node's
 * side does, does not.
 */
function crossesVertically(x: number, y1: number, y2: number, rect: Rect): boolean {
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  return (
    x > rect.x + EPSILON &&
    x < rect.x + rect.width - EPSILON &&
    bottom > rect.y + EPSILON &&
    top < rect.y + rect.height - EPSILON
  );
}

function same(a: number, b: number): boolean {
  return Math.abs(a - b) < EPSILON;
}
