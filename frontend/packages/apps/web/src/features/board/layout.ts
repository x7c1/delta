import type { Board } from '@delta/wire-gen';
import type {
  ELK,
  ElkExtendedEdge,
  ElkNode,
  LayoutOptions,
} from 'elkjs/lib/elk-api';

/**
 * The layout boundary of the board pane: the one place that turns a board —
 * nodes and edges, no coordinates — into positions, and the only module that
 * imports `elkjs` (a test checks it). The pane draws what `layout` returns as
 * it is, so swapping the algorithm means changing this file alone.
 */

/** A width and a height, in pixels. */
export interface Size {
  width: number;
  height: number;
}

/** An absolute rectangle: its top-left corner and its size, in pixels. */
export interface Rect extends Size {
  x: number;
  y: number;
}

/** A point, in the same coordinates as {@link Rect}. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Where everything on a board goes: a rectangle per node id, and per edge id
 * the polyline its route follows, from its source node to its target.
 */
export interface BoardLayout {
  nodes: ReadonlyMap<string, Rect>;
  edges: ReadonlyMap<string, readonly Point[]>;
}

/**
 * Names this module's layout in the layouts Delta keeps across reloads
 * (`/api/boards/{board_id}/layout`). Change it whenever what {@link layout}
 * does with `previous`, or the shape {@link keptLayout} writes, changes: a
 * kept layout under another name is then ignored rather than misread.
 */
export const LAYOUT_ENGINE = 'elk-layered/1';

/**
 * What is kept of a layout across reloads: only what the next run reads from
 * `previous` — each node's rectangle. Edge routes are recomputed every run,
 * so they are not kept.
 */
export interface KeptLayout {
  nodes: Record<string, Rect>;
}

/** The part of `placed` to keep across reloads, as {@link KeptLayout}. */
export function keptLayout(placed: BoardLayout): KeptLayout {
  return { nodes: Object.fromEntries(placed.nodes) };
}

/**
 * A layout kept across reloads, as `previous` for {@link layout}: `null`
 * unless it was written under {@link LAYOUT_ENGINE} and has the shape
 * {@link KeptLayout} describes, every number finite. Anything else is
 * ignored, and the board is laid out from scratch.
 */
export function previousFromKept(
  engine: string,
  kept: unknown,
): BoardLayout | null {
  if (engine !== LAYOUT_ENGINE || !isRecord(kept) || !isRecord(kept.nodes)) {
    return null;
  }
  const nodes = new Map<string, Rect>();
  for (const [id, rect] of Object.entries(kept.nodes)) {
    if (!isRect(rect)) {
      return null;
    }
    const { x, y, width, height } = rect;
    nodes.set(id, { x, y, width, height });
  }
  // `layout` reads no edge of `previous`.
  return { nodes, edges: new Map() };
}

/**
 * Whether `next` puts every node where `previous` had it: the same nodes, no
 * rectangle off by half a pixel or more. Such a run changed nothing worth
 * keeping.
 */
export function samePicture(
  previous: BoardLayout | null,
  next: BoardLayout,
): boolean {
  if (previous === null || previous.nodes.size !== next.nodes.size) {
    return false;
  }
  for (const [id, rect] of next.nodes) {
    const before = previous.nodes.get(id);
    if (
      before === undefined ||
      Math.abs(before.x - rect.x) >= 0.5 ||
      Math.abs(before.y - rect.y) >= 0.5 ||
      Math.abs(before.width - rect.width) >= 0.5 ||
      Math.abs(before.height - rect.height) >= 0.5
    ) {
      return false;
    }
  }
  return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRect(value: unknown): value is Rect {
  if (!isRecord(value)) {
    return false;
  }
  const finite = (key: string) =>
    typeof value[key] === 'number' && Number.isFinite(value[key]);
  return (
    finite('x') &&
    finite('y') &&
    finite('width') &&
    finite('height') &&
    (value.width as number) >= 0 &&
    (value.height as number) >= 0
  );
}

/** Gap between a new node and the lowest node it is seeded under. */
const SEED_GAP = 56;

/** Every layout: top to bottom, orthogonal routes, room for edge labels. */
const BASE_OPTIONS: LayoutOptions = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.padding': '[top=16,left=16,bottom=16,right=16]',
  'elk.spacing.nodeNode': '32',
  'elk.spacing.edgeNode': '16',
  // Wide enough for an edge label drawn at the middle of a route between two
  // layers: labels are not part of the layout.
  'elk.layered.spacing.nodeNodeBetweenLayers': '56',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
};

/**
 * With a previous layout, every phase that would otherwise decide the picture
 * afresh reads the seeded positions instead, so what the reader already knows
 * stays where it was.
 */
const INTERACTIVE_OPTIONS: LayoutOptions = {
  'elk.layered.cycleBreaking.strategy': 'INTERACTIVE',
  'elk.layered.layering.strategy': 'INTERACTIVE',
  'elk.layered.crossingMinimization.strategy': 'INTERACTIVE',
  'elk.layered.nodePlacement.strategy': 'INTERACTIVE',
};

let elk: Promise<ELK> | null = null;

/**
 * ELK, loaded on first use. The bundled build runs on the main thread (no
 * worker setup), which is fine for the board sizes expected; it is a large
 * module, so it is its own chunk and only a pane that lays a board out loads
 * it.
 */
function loadElk(): Promise<ELK> {
  elk ??= import('elkjs/lib/elk.bundled.js').then(
    ({ default: Elk }) => new Elk(),
  );
  return elk;
}

/**
 * Lay `board` out. `sizes` gives each node's size as it renders; `previous`
 * is the last layout of the same board, or `null` to lay it out from scratch.
 *
 * With `previous`, the layout keeps what the reader knows: ELK's layered
 * algorithm runs with its interactive strategies, seeded with the previous
 * positions, and a node the previous layout did not have is seeded just below
 * the known nodes it connects to (below the whole picture when it connects to
 * none). The result is then shifted so the nodes both layouts share move as
 * little as possible as a whole: ELK normalises its output to its own origin,
 * and a new node on the left would otherwise push everything right.
 */
export async function layout(
  board: Board,
  sizes: ReadonlyMap<string, Size>,
  previous: BoardLayout | null,
): Promise<BoardLayout> {
  const seeds = previous === null ? null : seedPositions(board, sizes, previous);
  const graph: ElkNode = {
    id: 'root',
    layoutOptions:
      seeds === null ? BASE_OPTIONS : { ...BASE_OPTIONS, ...INTERACTIVE_OPTIONS },
    children: board.nodes.map((node) => ({
      id: node.id,
      ...sizeOf(sizes, node.id),
      ...seeds?.get(node.id),
    })),
    edges: board.edges.map(
      (edge): ElkExtendedEdge => ({
        id: edge.id,
        sources: [edge.from],
        targets: [edge.to],
      }),
    ),
  };
  const laidOut = await (await loadElk()).layout(graph);

  const nodes = new Map<string, Rect>();
  for (const child of laidOut.children ?? []) {
    nodes.set(child.id, {
      x: child.x ?? 0,
      y: child.y ?? 0,
      width: child.width ?? 0,
      height: child.height ?? 0,
    });
  }
  const edges = new Map<string, Point[]>();
  for (const edge of laidOut.edges ?? []) {
    edges.set(
      edge.id,
      (edge.sections ?? []).flatMap((section) => [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ]),
    );
  }
  const shift = previous === null ? { x: 0, y: 0 } : anchorShift(nodes, previous);
  return translate({ nodes, edges }, shift);
}

function sizeOf(sizes: ReadonlyMap<string, Size>, id: string): Size {
  const size = sizes.get(id);
  if (size === undefined) {
    throw new Error(`no measured size for board node ${id}`);
  }
  return size;
}

/**
 * The position each node starts from in an interactive layout: where the
 * previous layout put it, or, for a new node, just below the known nodes it
 * connects to.
 */
function seedPositions(
  board: Board,
  sizes: ReadonlyMap<string, Size>,
  previous: BoardLayout,
): Map<string, Point> {
  const seeds = new Map<string, Point>();
  for (const node of board.nodes) {
    const known = previous.nodes.get(node.id);
    if (known !== undefined) {
      seeds.set(node.id, { x: known.x, y: known.y });
    }
  }
  // The known nodes still on the board; a removed node anchors nothing.
  const everything = board.nodes
    .map((node) => previous.nodes.get(node.id))
    .filter((rect): rect is Rect => rect !== undefined);
  for (const node of board.nodes) {
    if (seeds.has(node.id)) {
      continue;
    }
    const neighbours = board.edges
      .flatMap((edge) =>
        edge.to === node.id ? [edge.from] : edge.from === node.id ? [edge.to] : [],
      )
      .map((id) => previous.nodes.get(id))
      .filter((rect): rect is Rect => rect !== undefined);
    const anchors = neighbours.length > 0 ? neighbours : everything;
    const { width } = sizeOf(sizes, node.id);
    const bottom = Math.max(0, ...anchors.map((rect) => rect.y + rect.height));
    const centre =
      anchors.length === 0
        ? width / 2
        : anchors.reduce((sum, rect) => sum + rect.x + rect.width / 2, 0) /
          anchors.length;
    seeds.set(node.id, { x: centre - width / 2, y: bottom + SEED_GAP });
  }
  return seeds;
}

/**
 * The shift that puts the nodes both layouts share back where they were: the
 * median of their displacements on each axis, so one node that genuinely
 * moved does not drag the rest along.
 */
function anchorShift(
  nodes: ReadonlyMap<string, Rect>,
  previous: BoardLayout,
): Point {
  const dx: number[] = [];
  const dy: number[] = [];
  for (const [id, rect] of nodes) {
    const before = previous.nodes.get(id);
    if (before !== undefined) {
      dx.push(before.x - rect.x);
      dy.push(before.y - rect.y);
    }
  }
  return { x: median(dx), y: median(dy) };
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The point halfway along a polyline, by length: where an edge's label goes. */
export function midpoint(points: readonly Point[]): Point {
  const lengths = points
    .slice(1)
    .map((point, index) =>
      Math.hypot(point.x - points[index].x, point.y - points[index].y),
    );
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (remaining <= length && length > 0) {
      const [from, to] = [points[index], points[index + 1]];
      const t = remaining / length;
      return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    }
    remaining -= length;
  }
  return points[points.length - 1];
}

/**
 * The rectangle the whole drawing of `placed` covers: every node, every point
 * of every edge route, and every edge label's box (`labelSizes`, by edge id),
 * centred at the middle of its route. ELK's orthogonal routes can leave the
 * nodes' bounding box, so fitting only the nodes can cut an edge off. `null`
 * for an empty board.
 */
export function drawingBounds(
  placed: BoardLayout,
  labelSizes: ReadonlyMap<string, Size>,
): Rect | null {
  const rects: Rect[] = [...placed.nodes.values()];
  for (const [id, points] of placed.edges) {
    rects.push(...points.map((point) => ({ ...point, width: 0, height: 0 })));
    const label = labelSizes.get(id);
    if (label !== undefined && points.length >= 2) {
      const centre = midpoint(points);
      rects.push({
        x: centre.x - label.width / 2,
        y: centre.y - label.height / 2,
        ...label,
      });
    }
  }
  if (rects.length === 0) {
    return null;
  }
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function translate(
  { nodes, edges }: { nodes: Map<string, Rect>; edges: Map<string, Point[]> },
  shift: Point,
): BoardLayout {
  if (shift.x === 0 && shift.y === 0) {
    return { nodes, edges };
  }
  const move = (point: Point): Point => ({ x: point.x + shift.x, y: point.y + shift.y });
  return {
    nodes: new Map(
      [...nodes].map(([id, rect]) => [id, { ...rect, ...move(rect) }]),
    ),
    edges: new Map([...edges].map(([id, points]) => [id, points.map(move)])),
  };
}
