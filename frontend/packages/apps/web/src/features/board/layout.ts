import type { Board } from '@delta/wire-gen';
import type {
  ELK,
  ElkExtendedEdge,
  ElkNode,
  LayoutOptions,
} from 'elkjs/lib/elk-api';
import type { Point, Rect, Size } from './geometry';
import { straightenJogs } from './straighten';

/**
 * The layout boundary of the board pane: the one place that turns a board —
 * nodes and edges, no coordinates — into positions, and the only module that
 * imports `elkjs` (a test checks it). The pane draws what `layout` returns as
 * it is, so swapping the algorithm means changing this file and
 * `straighten.ts`, which corrects the routes ELK returns.
 */

export type { Point, Rect, Size } from './geometry';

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

/** Whether `a` and `b` differ by less than half a pixel on every side. */
function sameRect(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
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
    if (before === undefined || !sameRect(before, rect)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a node both `previous` and `next` place changed its place or size by
 * half a pixel or more. Layout arithmetic drifts by less between runs.
 */
export function anyNodeMoved(previous: BoardLayout, next: BoardLayout): boolean {
  for (const [id, rect] of next.nodes) {
    const before = previous.nodes.get(id);
    if (before !== undefined && !sameRect(before, rect)) {
      return true;
    }
  }
  return false;
}

/** `placed` without the nodes `ids` names; its edges as they are. */
export function withoutNodes(
  placed: BoardLayout,
  ids: ReadonlySet<string>,
): BoardLayout {
  if (ids.size === 0) {
    return placed;
  }
  return {
    nodes: new Map([...placed.nodes].filter(([id]) => !ids.has(id))),
    edges: placed.edges,
  };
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
 *
 * Every route then has the small jogs at its ends straightened (see
 * {@link straightenJogs}): with seeds, ELK keeps the nodes put but can leave
 * an edge a pixel or two off straight. Node positions stay as ELK gave them.
 */
export async function layout(
  board: Board,
  sizes: ReadonlyMap<string, Size>,
  previous: BoardLayout | null,
): Promise<BoardLayout> {
  const placed = await elkLayout(board, sizes, previous);
  return {
    nodes: placed.nodes,
    edges: straightenJogs(
      placed.nodes,
      placed.edges,
      new Map(
        board.edges.map((edge) => [edge.id, { source: edge.from, target: edge.to }]),
      ),
    ),
  };
}

/**
 * {@link layout} as ELK gives it, before the routes are straightened.
 * Exported for tests.
 */
export async function elkLayout(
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

/** How far apart two parallel segments may lie and still count as one line, px. */
const SHARED_TOLERANCE = 1;

/** A straight run of a route: its two ends. */
interface Piece {
  from: Point;
  to: Point;
}

/**
 * Where each edge label goes: per labelled edge id (those in `labelSizes`),
 * the label's box, centred on a part of its route that no other edge's route
 * runs along. Edges leaving one node share a trunk before they part, and a
 * label there could belong to any of them.
 *
 * Every segment of the route loses the parts that lie on a segment of another
 * route (parallel, within {@link SHARED_TOLERANCE}, and overlapping). Of the
 * straight pieces left, the label goes at the middle of the longest one long
 * enough for the label along it (its width on a horizontal piece, its height
 * on a vertical one), or of the longest one when none is. When the whole
 * route is shared, it goes at the middle of the last segment, the one
 * entering the target. Labels stay outside the layout: elkjs reads no seed
 * for a label, so placing them there would move them on every re-layout.
 */
export function placeLabels(
  edges: ReadonlyMap<string, readonly Point[]>,
  labelSizes: ReadonlyMap<string, Size>,
): Map<string, Rect> {
  const segments = new Map(
    [...edges].map(([id, points]) => [id, segmentsOf(points)] as const),
  );
  const boxes = new Map<string, Rect>();
  for (const [id, size] of labelSizes) {
    const own = segments.get(id) ?? [];
    if (own.length === 0) {
      continue;
    }
    const others = [...segments]
      .filter(([other]) => other !== id)
      .flatMap(([, pieces]) => pieces);
    const free = own.flatMap((segment) => unshared(segment, others));
    const fits = free.filter((piece) => pieceLength(piece) >= along(piece, size));
    const chosen =
      longest(fits) ?? longest(free) ?? own[own.length - 1];
    const centre = {
      x: (chosen.from.x + chosen.to.x) / 2,
      y: (chosen.from.y + chosen.to.y) / 2,
    };
    boxes.set(id, {
      x: centre.x - size.width / 2,
      y: centre.y - size.height / 2,
      ...size,
    });
  }
  return boxes;
}

/** The non-empty segments of a polyline, in route order. */
function segmentsOf(points: readonly Point[]): Piece[] {
  return points
    .slice(1)
    .map((to, index) => ({ from: points[index], to }))
    .filter((piece) => pieceLength(piece) > 0);
}

function pieceLength({ from, to }: Piece): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/** How much of `piece` a label of `size` takes up along it. */
function along({ from, to }: Piece, size: Size): number {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
    ? size.width
    : size.height;
}

/** The first longest piece, by route order; `undefined` for none. */
function longest(pieces: readonly Piece[]): Piece | undefined {
  return pieces.reduce<Piece | undefined>(
    (best, piece) =>
      best === undefined || pieceLength(piece) > pieceLength(best) ? piece : best,
    undefined,
  );
}

/**
 * What is left of `segment` once every part that lies on one of `others` is
 * taken away. Only horizontal and vertical segments (all an orthogonal route
 * has) can be shared; any other segment is kept whole.
 */
function unshared(segment: Piece, others: readonly Piece[]): Piece[] {
  const horizontal = segment.from.y === segment.to.y;
  if (!horizontal && segment.from.x !== segment.to.x) {
    return [segment];
  }
  // Positions along the segment's axis, and the fixed coordinate across it.
  const axis = (point: Point) => (horizontal ? point.x : point.y);
  const across = (point: Point) => (horizontal ? point.y : point.x);
  const at = (value: number): Point =>
    horizontal
      ? { x: value, y: segment.from.y }
      : { x: segment.from.x, y: value };
  let free: [number, number][] = [
    [
      Math.min(axis(segment.from), axis(segment.to)),
      Math.max(axis(segment.from), axis(segment.to)),
    ],
  ];
  for (const other of others) {
    const parallel = horizontal
      ? other.from.y === other.to.y
      : other.from.x === other.to.x;
    if (
      !parallel ||
      Math.abs(across(other.from) - across(segment.from)) > SHARED_TOLERANCE
    ) {
      continue;
    }
    const low = Math.min(axis(other.from), axis(other.to));
    const high = Math.max(axis(other.from), axis(other.to));
    free = free.flatMap(([start, end]): [number, number][] =>
      high <= start || low >= end
        ? [[start, end]]
        : [
            ...(low > start ? [[start, low] as [number, number]] : []),
            ...(high < end ? [[high, end] as [number, number]] : []),
          ],
    );
  }
  return free
    .filter(([start, end]) => end - start > SHARED_TOLERANCE)
    .map(([start, end]) => ({ from: at(start), to: at(end) }));
}

/**
 * The rectangle the whole drawing of `placed` covers: every node, every point
 * of every edge route, and every edge label's box (`labels`, by edge id, as
 * {@link placeLabels} gives them). ELK's orthogonal routes can leave the
 * nodes' bounding box, so fitting only the nodes can cut an edge off. `null`
 * for an empty board.
 */
export function drawingBounds(
  placed: BoardLayout,
  labels: ReadonlyMap<string, Rect>,
): Rect | null {
  const rects: Rect[] = [...placed.nodes.values(), ...labels.values()];
  for (const points of placed.edges.values()) {
    rects.push(...points.map((point) => ({ ...point, width: 0, height: 0 })));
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
