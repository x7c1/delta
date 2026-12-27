import type { Board } from '@delta/wire-gen';
import Elk, {
  type ElkExtendedEdge,
  type ElkNode,
  type LayoutOptions,
} from 'elkjs/lib/elk-api.js';
import type { Point, Rect, Size } from './geometry';
import type { Graph, GraphNode, PlacedGraph } from './graph';
import { layoutWithGroups, type PlacedGroup } from './groupLayout';
import { wrapped } from './groupWrap';
import type { BoardSizes } from './laneGrid';
import { layoutWithLanes } from './laneLayout';
import { pieceLength, segmentsOf, unshared, type Piece } from './pieces';
import { straightenJogs } from './straighten';

/**
 * The layout boundary of the board pane: the one place that turns a board —
 * nodes and edges, no coordinates — into positions, and the only module that
 * imports `elkjs` (a test checks it), besides `elkWorker.ts`, the Web Worker
 * ELK runs in. The pane draws what `layout` returns as it is, so swapping the
 * algorithm means changing this file and `straighten.ts`, which corrects the
 * routes ELK returns. A board with lanes is laid out by `laneLayout.ts`, which
 * has this file run ELK on the part of the board that is in no lane, and one
 * with groups by `groupLayout.ts`, which has it run ELK on the nested frames,
 * by way of `groupWrap.ts`, which puts what no edge joins there on rows.
 */

export type { Point, Rect, Size } from './geometry';

export type { PlacedGroup } from './groupLayout';
export type { BoardSizes } from './laneGrid';

/**
 * Where everything on a board goes: a rectangle per node id, per edge id the
 * polyline its route follows, from its source node to its target, per lane
 * id its band, which holds the lane's nodes, and per group id its frame, which
 * holds what is in the group, and where its name goes in it. The bands do not
 * overlap, and those of the lanes in one group, or in none, stand in the
 * board's order from left to right.
 */
export interface BoardLayout {
  nodes: ReadonlyMap<string, Rect>;
  edges: ReadonlyMap<string, readonly Point[]>;
  lanes: ReadonlyMap<string, Rect>;
  groups: ReadonlyMap<string, PlacedGroup>;
}

/**
 * Names this module's layout in the layouts Delta keeps across reloads
 * (`/api/boards/{board_id}/layout`). Change it whenever what {@link layout}
 * does with `previous`, or the shape {@link keptLayout} writes, changes: a
 * kept layout under another name is then ignored rather than misread.
 */
export const LAYOUT_ENGINE = 'elk-layered-wrapped-groups/1';

/**
 * What is kept of a layout across reloads: only what the next run reads from
 * `previous` — each node's rectangle, which places the new picture where the
 * reader last saw the board (see {@link layout}). Edge routes, lanes and
 * groups are recomputed every run, so they are not kept.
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
 * ignored, and the board is laid out without one.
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
  // `layout` reads no edge, lane or group of `previous`.
  return { nodes, edges: new Map(), lanes: new Map(), groups: new Map() };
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

/** `placed` without the nodes `ids` names; the rest of it as it is. */
export function withoutNodes(
  placed: BoardLayout,
  ids: ReadonlySet<string>,
): BoardLayout {
  if (ids.size === 0) {
    return placed;
  }
  return {
    ...placed,
    nodes: new Map([...placed.nodes].filter(([id]) => !ids.has(id))),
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

/** Every layout: top to bottom, orthogonal routes, room for edge labels. */
const BASE_OPTIONS: LayoutOptions = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.padding': '[top=16,left=16,bottom=16,right=16]',
  'elk.spacing.nodeNode': '32',
  'elk.spacing.edgeNode': '16',
  // Wide enough for an edge label drawn at the middle of a route between two
  // layers: ELK is not given the labels.
  'elk.layered.spacing.nodeNodeBetweenLayers': '56',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
};

/**
 * How long a layout may take, when a picture of the board is already shown,
 * before {@link layout} stops waiting for it (see {@link LayoutRunOptions}).
 */
export const LAYOUT_TIMEOUT_MS = 3_000;

/**
 * What {@link layout} rejects with when it gave up on a layout after
 * {@link LAYOUT_TIMEOUT_MS}. The engine was stopped with it, and the next
 * layout starts a new one.
 */
export class LayoutTimeoutError extends Error {
  constructor() {
    super(`laying the board out took longer than ${LAYOUT_TIMEOUT_MS} ms`);
    this.name = 'LayoutTimeoutError';
  }
}

/** The time one layout may take, for all of its runs of ELK together. */
class TimeLimit {
  private end = performance.now() + LAYOUT_TIMEOUT_MS;

  /** How much of it is left, ms. */
  left(): number {
    return Math.max(0, this.end - performance.now());
  }

  /** Start over, when the time went into an engine that another layout stopped. */
  restart(): void {
    this.end = performance.now() + LAYOUT_TIMEOUT_MS;
  }
}

/** How {@link layout} runs. */
export interface LayoutRunOptions {
  /**
   * Give up after {@link LAYOUT_TIMEOUT_MS}, rejecting with
   * {@link LayoutTimeoutError}. For a board whose previous picture is on
   * screen and can stay there; a board with nothing shown yet waits however
   * long its first layout takes.
   */
  timeLimit?: boolean;
}

/**
 * What lays a graph out: ELK, behind the one call {@link layout} makes, and a
 * way to stop it. {@link setLayoutEngineFactory} replaces it, for tests.
 */
export interface LayoutEngine {
  layout(graph: ElkNode): Promise<ElkNode>;
  /**
   * Stop the engine, so that it uses no more CPU. A layout still running on
   * it never answers.
   */
  terminate(): void;
}

/** The engine in use, and how to fail each layout still waiting on it. */
interface RunningEngine {
  engine: LayoutEngine;
  waiting: Set<() => void>;
}

/** Rejected with when another layout's time limit stopped the engine. */
class EngineStopped extends Error {}

let engineFactory: () => LayoutEngine = defaultEngine;
let running: RunningEngine | null = null;

/**
 * Make every layout from now on run on an engine `factory` makes, or, given
 * `null`, on the default one. A layout already running finishes, or not, on
 * the engine it started on. For tests.
 */
export function setLayoutEngineFactory(
  factory: (() => LayoutEngine) | null,
): void {
  engineFactory = factory ?? defaultEngine;
  running = null;
}

/**
 * ELK in a Web Worker, so a layout never blocks the page: `elkjs`'s API on
 * this thread posts each layout to `elkWorker.ts`, which the build emits as a
 * file of its own, served from the page's origin (the Content-Security-Policy
 * allows workers from `script-src 'self'` alone). ELK is large, so neither the
 * app's main chunk nor the board pane's carries it.
 *
 * Where there is no `Worker` (the unit tests, under jsdom) ELK runs in
 * process instead, from its bundled build. A production build drops that
 * branch, so it ships ELK once, in the worker.
 */
function defaultEngine(): LayoutEngine {
  if (!import.meta.env.PROD && typeof Worker === 'undefined') {
    return inProcessEngine();
  }
  const elk = new Elk({
    workerFactory: () =>
      new Worker(new URL('./elkWorker.ts', import.meta.url), { type: 'module' }),
  });
  return {
    layout: (graph) => elk.layout(graph),
    terminate: () => elk.terminateWorker(),
  };
}

/** ELK on this thread, loaded on first use; it cannot be stopped. */
function inProcessEngine(): LayoutEngine {
  const elk = import('elkjs/lib/elk.bundled.js').then(
    ({ default: Bundled }) => new Bundled(),
  );
  return {
    layout: async (graph) => (await elk).layout(graph),
    terminate: () => {},
  };
}

/**
 * Lay `graph` out on the engine in use, starting one when there is none. A
 * layout whose engine another layout's time limit stopped runs again on the
 * next engine, with all of its own time again.
 */
async function runElk(graph: ElkNode, limit: TimeLimit | null): Promise<ElkNode> {
  for (;;) {
    running ??= { engine: engineFactory(), waiting: new Set() };
    try {
      return await runOn(running, graph, limit);
    } catch (error) {
      if (!(error instanceof EngineStopped)) {
        throw error;
      }
      limit?.restart();
    }
  }
}

function runOn(
  on: RunningEngine,
  graph: ElkNode,
  limit: TimeLimit | null,
): Promise<ElkNode> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = () => {
      clearTimeout(timer);
      reject(new EngineStopped());
    };
    const settle = () => {
      clearTimeout(timer);
      on.waiting.delete(stopped);
    };
    on.waiting.add(stopped);
    if (limit !== null) {
      timer = setTimeout(() => {
        settle();
        stopEngine(on);
        reject(new LayoutTimeoutError());
      }, limit.left());
    }
    on.engine.layout(graph).then(
      (result) => {
        settle();
        resolve(result);
      },
      (error: unknown) => {
        settle();
        reject(error);
      },
    );
  });
}

/**
 * Stop `engine`, so the next layout starts a new one, and run every layout
 * still waiting on it again there.
 */
function stopEngine(engine: RunningEngine): void {
  if (running === engine) {
    running = null;
  }
  engine.engine.terminate();
  const waiting = [...engine.waiting];
  engine.waiting.clear();
  for (const stopped of waiting) {
    stopped();
  }
}

/**
 * Lay `board` out. `sizes` gives the size of each part as it renders;
 * `previous` is the last layout of the same board, or `null` for none.
 *
 * A board with no lanes and no groups is laid out by ELK. Every route then has the small
 * jogs at its ends straightened (see {@link straightenJogs}); node positions
 * stay as ELK gave them. A board with lanes has the nodes in them on a grid,
 * and ELK lays out the rest around it (see {@link layoutWithLanes}). A board
 * with groups has each as a frame around what it holds, lanes or not (see
 * {@link layoutWithGroups}), and what no edge joins there on rows (see
 * {@link wrapped}).
 *
 * Every run lays the board out from scratch, so that each edit gets routes
 * chosen afresh rather than ones that degrade edit by edit, and a board that
 * was not edited is laid out exactly as before. `previous` only keeps the
 * picture from jumping as a whole: the result is shifted so the nodes both
 * layouts share move as little as possible together (the median of their
 * displacements on each axis). ELK normalises its output to its own origin,
 * and a new node on the left would otherwise push everything right. The pane
 * animates the nodes that still moved.
 *
 * With `options.timeLimit`, the run gives up after {@link LAYOUT_TIMEOUT_MS}
 * (see {@link LayoutRunOptions}).
 */
export async function layout(
  board: Board,
  sizes: BoardSizes,
  previous: BoardLayout | null,
  { timeLimit = false }: LayoutRunOptions = {},
): Promise<BoardLayout> {
  const limit = timeLimit ? new TimeLimit() : null;
  if (board.lanes.length > 0 || board.groups.length > 0) {
    // A size missing from `sizes` is an error, as it is without either.
    board.nodes.forEach((node) => sizeOf(sizes, node.id));
    const placeAround = (graph: Graph, label: Size | null) =>
      placeGraph(graph, limit, label === null ? {} : labelRoom(label));
    const placed =
      board.groups.length > 0
        ? await layoutWithGroups(board, sizes, wrapped(placeAround))
        : { ...(await layoutWithLanes(board, sizes, placeAround)), groups: new Map() };
    return shiftedOnto(previous, placed);
  }
  const placed = await elkLayout(board, sizes, previous, limit);
  return {
    ...placed,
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
 * {@link layout} of a board with no lanes and no groups as ELK gives it,
 * before the routes are straightened. Exported for tests.
 */
export async function elkLayout(
  board: Board,
  sizes: BoardSizes,
  previous: BoardLayout | null,
  limit: TimeLimit | null = null,
): Promise<BoardLayout> {
  // In the board's order: ELK's layered algorithm is deterministic for a
  // given input, so an unedited board is laid out the same way every time.
  const placed = await placeGraph(
    {
      nodes: board.nodes.map((node) => ({ id: node.id, ...sizeOf(sizes, node.id) })),
      edges: board.edges,
    },
    limit,
  );
  return shiftedOnto(previous, { ...placed, lanes: new Map(), groups: new Map() });
}

/**
 * The further options of a graph in which nodes hold other nodes: all of it is
 * laid out in one run, and every position is relative to the whole graph, not
 * to the node around it.
 */
const NESTED_OPTIONS: LayoutOptions = {
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.json.shapeCoords': 'ROOT',
  'elk.json.edgeCoords': 'ROOT',
};

/** Lay `graph` out with ELK, under `BASE_OPTIONS` with `overrides` over them. */
async function placeGraph(
  graph: Graph,
  limit: TimeLimit | null,
  overrides: LayoutOptions = {},
): Promise<PlacedGraph> {
  const options = { ...BASE_OPTIONS, ...overrides };
  const holding = new Set(graph.nodes.flatMap(({ parent }) => parent ?? []));
  const children: ElkNode[] = [];
  const elkNodes = new Map(
    graph.nodes.map((node) => [
      node.id,
      holding.has(node.id) ? elkFrame(node, options) : elkNode(node),
    ]),
  );
  for (const { id, parent } of graph.nodes) {
    const around = parent === undefined ? undefined : elkNodes.get(parent);
    (around?.children ?? children).push(elkNodes.get(id) as ElkNode);
  }
  const laidOut = await runElk(
    {
      id: 'root',
      layoutOptions: { ...options, ...(holding.size === 0 ? {} : NESTED_OPTIONS) },
      children,
      edges: graph.edges.map(
        (edge): ElkExtendedEdge => ({
          id: edge.id,
          sources: [edge.from],
          targets: [edge.to],
        }),
      ),
    },
    limit,
  );

  const nodes = new Map<string, Rect>();
  const found = [...(laidOut.children ?? [])];
  // `found` grows while it is walked, until every node is in it.
  for (const child of found) {
    nodes.set(child.id, {
      x: child.x ?? 0,
      y: child.y ?? 0,
      width: child.width ?? 0,
      height: child.height ?? 0,
    });
    found.push(...(child.children ?? []));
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
  return { nodes, edges };
}

/** A node with others in it, whose children are yet to be added; ELK sizes it to hold them. */
function elkFrame({ id, width, height, padding }: GraphNode, options: LayoutOptions): ElkNode {
  const { top, left, right, bottom } = padding ?? { top: 0, left: 0, right: 0, bottom: 0 };
  return {
    id,
    layoutOptions: {
      ...options,
      'elk.padding': `[top=${top},left=${left},bottom=${bottom},right=${right}]`,
      // ELK lays out a drawing that runs down as one that runs right, and turns
      // the result, but it does not turn these options of a node with others in
      // it. So the least size is given as height, then width, and centring
      // across the frame as `V_CENTER`.
      'elk.nodeSize.constraints': 'MINIMUM_SIZE',
      'elk.nodeSize.minimum': `(${height}, ${width})`,
      'elk.contentAlignment': '[H_LEFT, V_CENTER]',
    },
    children: [],
  };
}

function elkNode({ id, width, height, ports }: GraphNode): ElkNode {
  if (ports === undefined) {
    return { id, width, height };
  }
  return {
    id,
    width,
    height,
    layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
    ports: ports.map((port) => ({
      id: port.id,
      x: port.x,
      y: port.side === 'top' ? 0 : height,
      width: 0,
      height: 0,
      layoutOptions: { 'elk.port.side': port.side === 'top' ? 'NORTH' : 'SOUTH' },
    })),
  };
}

/**
 * The spacing that keeps a label as large as `label`, wherever on a route it
 * goes, off the nodes: half its width beside a line down, and its height
 * between a node and a line across.
 */
function labelRoom(label: Size): LayoutOptions {
  const atLeast = (option: string, needed: number) => ({
    [option]: String(Math.max(Number(BASE_OPTIONS[option]), Math.ceil(needed))),
  });
  const beside = label.width / 2 + 8;
  return {
    ...atLeast('elk.spacing.nodeNode', beside),
    ...atLeast('elk.spacing.edgeNode', beside),
    ...atLeast('elk.layered.spacing.edgeNodeBetweenLayers', label.height + 4),
    // Between parts of the board that no edge joins; ELK's own default is 20.
    'elk.spacing.componentComponent': String(Math.max(32, Math.ceil(beside))),
  };
}

/** `placed` where the reader last saw the board (see {@link layout}). */
function shiftedOnto(previous: BoardLayout | null, placed: BoardLayout): BoardLayout {
  return previous === null ? placed : translate(placed, anchorShift(placed.nodes, previous));
}

function sizeOf(sizes: BoardSizes, id: string): Size {
  const size = sizes.nodes.get(id);
  if (size === undefined) {
    throw new Error(`no measured size for board node ${id}`);
  }
  return size;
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

/** The least space between two edge labels' boxes, px. */
const LABEL_GAP = 2;
/** How far apart the places tried for a label along a piece lie, px. */
const LABEL_STEP = 4;

/**
 * Where each edge label goes: per labelled edge id (those in `labelSizes`),
 * the label's box, centred on a part of its route that no other edge's route
 * runs along. Edges leaving one node share a trunk before they part, and a
 * label there could belong to any of them.
 *
 * Every segment of the route loses the parts that lie on a segment of another
 * route (see {@link unshared}). Of the straight pieces left, the label goes at
 * the middle of the longest one long enough for the label along it (its width
 * on a horizontal piece, its height on a vertical one), or of the longest one
 * when none is. When the whole route is shared, it goes at the middle of the
 * last segment, the one entering the target. The layout only leaves room for
 * labels: a fixed space between layers without lanes or groups (see
 * `BASE_OPTIONS`), and with them as much as the board's labels need (see
 * {@link layoutWithLanes} and {@link layoutWithGroups}).
 *
 * Labels are placed one by one, and none goes where it would overlap one
 * placed before it (within {@link LABEL_GAP}), or a group's name: when its
 * place above is taken, it slides along that piece, nearest the middle first,
 * then tries the other pieces, those it fits along first and the longer before
 * the shorter. Only when every place is taken does it go where it would have
 * gone, over another. On a board with groups, it takes a place across the
 * border of a frame of `on`, or of a lane's band, only when no other is left:
 * the colour behind it changes there, and it can have only one of the two.
 */
export function placeLabels(
  edges: ReadonlyMap<string, readonly Point[]>,
  labelSizes: ReadonlyMap<string, Size>,
  on: Pick<BoardLayout, 'lanes' | 'groups'> = { lanes: new Map(), groups: new Map() },
): Map<string, Rect> {
  const segments = new Map(
    [...edges].map(([id, points]) => [id, segmentsOf(points)] as const),
  );
  const boxes = new Map<string, Rect>();
  const groups = [...on.groups.values()];
  const grounds =
    groups.length === 0 ? [] : [...groups.map(({ frame }) => frame), ...on.lanes.values()];
  const taken: Rect[] = groups.map(({ name }) => name);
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
    const rest = [
      ...byLength(fits),
      ...byLength(free.filter((piece) => !fits.includes(piece))),
    ].filter((piece) => piece !== chosen);
    const boxAt = (centre: Point): Rect => ({
      x: centre.x - size.width / 2,
      y: centre.y - size.height / 2,
      ...size,
    });
    const places = [chosen, ...rest]
      .flatMap((piece) => centresAlong(piece, size))
      .map(boxAt)
      .filter((candidate) => !taken.some((other) => near(candidate, other)));
    const box =
      places.find((candidate) => !grounds.some((ground) => straddles(candidate, ground))) ??
      places[0] ??
      boxAt(midpointOf(chosen));
    boxes.set(id, box);
    taken.push(box);
  }
  return boxes;
}

function midpointOf({ from, to }: Piece): Point {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/** `pieces`, longest first; pieces of one length keep their order. */
function byLength(pieces: readonly Piece[]): Piece[] {
  return [...pieces].sort((a, b) => pieceLength(b) - pieceLength(a));
}

/**
 * The centres a label of `size` can take on `piece`, nearest its middle first,
 * {@link LABEL_STEP} apart either way, as far as the label stays within the
 * piece along it; just the middle when it does not fit along it.
 */
function centresAlong(piece: Piece, size: Size): Point[] {
  const length = pieceLength(piece);
  const middle = midpointOf(piece);
  const reach = (length - along(piece, size)) / 2;
  if (reach <= 0) {
    return [middle];
  }
  const unit = {
    x: (piece.to.x - piece.from.x) / length,
    y: (piece.to.y - piece.from.y) / length,
  };
  const centres = [middle];
  for (let offset = LABEL_STEP; offset <= reach; offset += LABEL_STEP) {
    for (const sign of [1, -1]) {
      centres.push({
        x: middle.x + unit.x * offset * sign,
        y: middle.y + unit.y * offset * sign,
      });
    }
  }
  return centres;
}

/** Whether `box` lies across the border of `ground`, partly in it and partly not. */
function straddles(box: Rect, ground: Rect): boolean {
  const meets =
    box.x < ground.x + ground.width &&
    ground.x < box.x + box.width &&
    box.y < ground.y + ground.height &&
    ground.y < box.y + box.height;
  const within =
    box.x >= ground.x &&
    box.x + box.width <= ground.x + ground.width &&
    box.y >= ground.y &&
    box.y + box.height <= ground.y + ground.height;
  return meets && !within;
}

/** Whether two boxes overlap, or lie within {@link LABEL_GAP} of each other. */
function near(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width + LABEL_GAP &&
    b.x < a.x + a.width + LABEL_GAP &&
    a.y < b.y + b.height + LABEL_GAP &&
    b.y < a.y + a.height + LABEL_GAP
  );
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
 * The rectangle the whole drawing of `placed` covers: every node, every point
 * of every edge route, every lane's band, every group's frame, and every edge
 * label's box (`labels`, by edge id, as {@link placeLabels} gives them). ELK's
 * orthogonal routes can leave the nodes' bounding box, so fitting only the
 * nodes can cut an edge off. `null` for an empty board.
 */
export function drawingBounds(
  placed: BoardLayout,
  labels: ReadonlyMap<string, Rect>,
): Rect | null {
  const rects: Rect[] = [
    ...placed.nodes.values(),
    ...placed.lanes.values(),
    ...[...placed.groups.values()].map(({ frame }) => frame),
    ...labels.values(),
  ];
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

function translate(placed: BoardLayout, shift: Point): BoardLayout {
  if (shift.x === 0 && shift.y === 0) {
    return placed;
  }
  const move = <T extends Point>(item: T): T => ({
    ...item,
    x: item.x + shift.x,
    y: item.y + shift.y,
  });
  return {
    nodes: new Map([...placed.nodes].map(([id, rect]) => [id, move(rect)])),
    edges: new Map([...placed.edges].map(([id, points]) => [id, points.map(move)])),
    lanes: new Map([...placed.lanes].map(([id, lane]) => [id, move(lane)])),
    groups: new Map(
      [...placed.groups].map(([id, { frame, name }]) => [
        id,
        { frame: move(frame), name: move(name) },
      ]),
    ),
  };
}
