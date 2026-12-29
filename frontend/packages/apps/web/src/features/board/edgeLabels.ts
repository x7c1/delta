import type { Point, Rect, Size } from './geometry';
import type { GraphEdge } from './graph';
import type { BoardSizes } from './laneGrid';
import { pieceLength, segmentsOf, unshared, type Piece } from './pieces';

/**
 * Edge labels: the room a layout is asked to keep for each, and where each goes
 * once the routes are known.
 */

/** The least space between a label's box and another edge's route, px. */
export const LABEL_CLEARANCE = 4;
/** The least length of its own edge seen on either side of a label, px: enough for an arrowhead. */
const LABEL_LEAD = 12;
/** The least space between two edge labels' boxes, px. */
const LABEL_GAP = 2;
/** How far apart the places tried for a label along a piece lie, px. */
const LABEL_STEP = 4;

/**
 * The box of the label of the edge `id` as a graph to lay out has it, if it has one.
 * `near` is the end of the graph's edge that the board's edge starts at.
 */
export function labelBoxOf(
  sizes: BoardSizes,
  id: string,
  near: 'from' | 'to',
): GraphEdge['labelBox'] {
  const size = sizes.edgeLabels.get(id);
  return size === undefined ? undefined : { size, near };
}

/** What a label is kept off, besides edges and other labels. */
export interface LabelGround {
  nodes: ReadonlyMap<string, Rect>;
  lanes: ReadonlyMap<string, Rect>;
  groups: ReadonlyMap<string, { frame: Rect; name: Rect }>;
}

const NO_GROUND: LabelGround = { nodes: new Map(), lanes: new Map(), groups: new Map() };

/** A place for a label, and how far along the route from its start the middle of it is. */
interface Place {
  box: Rect;
  distance: number;
}

/**
 * Where each edge label goes: per labelled edge id (those in `labelSizes`),
 * the label's box, centred on a part of its route that no other edge's route
 * runs along. Edges leaving one node share a trunk before they part, and a
 * label there could belong to any of them.
 *
 * A label covers the line under it, so a place is good only where it covers no
 * other edge's route ({@link LABEL_CLEARANCE}), and where its own is seen on both
 * sides of it ({@link LABEL_LEAD}): then it is plain which edge it is on. Of the
 * good places it takes the one nearest the start of the route, where a reader who
 * follows the edge comes from. The layout keeps room for such a place where it
 * can (see `GraphEdge.labelBox`).
 *
 * Labels are placed one by one, and none goes where it would overlap a node, a
 * group's name or a label placed before it (within {@link LABEL_GAP}). On a board
 * with groups, it takes a place across the border of a frame of `on`, or of a
 * lane's band, only when no other is as good: the colour behind it changes there,
 * and it can have only one of the two.
 *
 * An edge from a node to itself has its label beside it when no place on it is
 * good ({@link besideLoop}). With no good place left, any other label goes where it at least covers no other edge,
 * and failing that where {@link leastBad} puts it.
 */
export function placeLabels(
  edges: ReadonlyMap<string, readonly Point[]>,
  labelSizes: ReadonlyMap<string, Size>,
  on: LabelGround = NO_GROUND,
): Map<string, Rect> {
  const segments = new Map(
    [...edges].map(([id, points]) => [id, segmentsOf(points)] as const),
  );
  const boxes = new Map<string, Rect>();
  const groups = [...on.groups.values()];
  const grounds =
    groups.length === 0 ? [] : [...groups.map(({ frame }) => frame), ...on.lanes.values()];
  const nodes = [...on.nodes.values()];
  const taken: Rect[] = groups.map(({ name }) => name);
  for (const [id, size] of labelSizes) {
    const own = segments.get(id) ?? [];
    if (own.length === 0) {
      continue;
    }
    const others = [...segments]
      .filter(([other]) => other !== id)
      .flatMap(([, pieces]) => pieces);
    const isWithin = (box: Rect) => !grounds.some((ground) => straddles(box, ground));
    const isClear = (box: Rect) =>
      !others.some((other) => touches(box, other)) &&
      !taken.some((other) => near(box, other)) &&
      !nodes.some((node) => near(box, node));
    const nearestStart = (lead: number): Rect | undefined => {
      const places = placesAlong(own, others, size, lead)
        .filter(({ box }) => isClear(box))
        .sort((a, b) => a.distance - b.distance);
      return (places.find(({ box }) => isWithin(box)) ?? places[0])?.box;
    };
    const loop = besideLoop(own, nodes, size);
    const box =
      nearestStart(LABEL_LEAD) ??
      loop.find(isClear) ??
      loop[0] ??
      nearestStart(0) ??
      leastBad(own, others, size, taken, isWithin);
    boxes.set(id, box);
    taken.push(box);
  }
  return boxes;
}

/**
 * The places for the label of an edge from a node to itself, best first; none
 * for any other edge. Such an edge can run so close to its node that a label on
 * it would cover the node; the label then goes beside it, on the side away from the
 * node, where the layout keeps its room: level with the run farthest out, or
 * moved along that run by up to half the label's own extent.
 */
function besideLoop(own: readonly Piece[], nodes: readonly Rect[], size: Size): Rect[] {
  const [start, end] = [own[0].from, own[own.length - 1].to];
  const node = nodes.find((rect) => isOn(start, rect) && isOn(end, rect));
  if (node === undefined) {
    return [];
  }
  const points = own.flatMap(({ from, to }) => [from, to]);
  const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const [aside, above] = [size.width / 2 + LABEL_CLEARANCE, size.height / 2 + LABEL_CLEARANCE];
  const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const out = [
    { by: node.x - left, x: left - aside, y: middle.y },
    { by: right - (node.x + node.width), x: right + aside, y: middle.y },
    { by: node.y - top, x: middle.x, y: top - above },
    { by: bottom - (node.y + node.height), x: middle.x, y: bottom + above },
  ].reduce((most, side) => (side.by > most.by ? side : most));
  const isUpright = out.y === middle.y;
  const places = [boxAt(out, size)];
  const reach = (isUpright ? size.height : size.width) / 2;
  for (let offset = LABEL_STEP; offset <= reach; offset += LABEL_STEP) {
    for (const by of [offset, -offset]) {
      places.push(
        boxAt(isUpright ? { x: out.x, y: out.y + by } : { x: out.x + by, y: out.y }, size),
      );
    }
  }
  return places;
}

/** Whether `point` lies in `rect` or on its border. */
function isOn({ x, y }: Point, rect: Rect): boolean {
  const slack = 0.5;
  return (
    x >= rect.x - slack &&
    x <= rect.x + rect.width + slack &&
    y >= rect.y - slack &&
    y <= rect.y + rect.height + slack
  );
}

/**
 * The places for a label of `size` on the parts of the route `own` that none of
 * `others` runs along, {@link LABEL_STEP} apart, each with `lead` or more of its
 * part left on either side.
 */
function placesAlong(
  own: readonly Piece[],
  others: readonly Piece[],
  size: Size,
  lead: number,
): Place[] {
  const places: Place[] = [];
  let before = 0;
  for (const segment of own) {
    for (const piece of unshared(segment, others)) {
      const [low, high] = [piece.from, piece.to]
        .map((end) => pieceLength({ from: segment.from, to: end }))
        .sort((a, b) => a - b);
      const aside = along(piece, size) / 2 + lead;
      for (let at = low + aside; at <= high - aside; at += LABEL_STEP) {
        places.push({ box: boxAt(pointAt(segment, at), size), distance: before + at });
      }
    }
    before += pieceLength(segment);
  }
  return places;
}

/**
 * Where a label goes that covers another edge wherever it is, or has no room
 * along its own: at the middle of the longest part of its route that no other
 * runs along and that is long enough for it, or of the longest one when none is.
 * When the whole route is shared, it goes at the middle of the last segment, the
 * one entering the target. When something in `taken` is there, it slides along
 * that part, nearest the middle first, then tries the other parts. Only when every
 * place is taken does it go where it would have gone, over what is there.
 */
function leastBad(
  own: readonly Piece[],
  others: readonly Piece[],
  size: Size,
  taken: readonly Rect[],
  isWithin: (box: Rect) => boolean,
): Rect {
  const free = own.flatMap((segment) => unshared(segment, others));
  const fits = (piece: Piece) => pieceLength(piece) >= along(piece, size);
  const pieces = [
    ...byLength(free.filter(fits)),
    ...byLength(free.filter((piece) => !fits(piece))),
  ];
  const chosen = pieces.length === 0 ? [own[own.length - 1]] : pieces;
  const places = chosen
    .flatMap((piece) => centresAlong(piece, size))
    .map((centre) => boxAt(centre, size))
    .filter((box) => !taken.some((other) => near(box, other)));
  return places.find(isWithin) ?? places[0] ?? boxAt(midpointOf(chosen[0]), size);
}

function boxAt(centre: Point, size: Size): Rect {
  return { x: centre.x - size.width / 2, y: centre.y - size.height / 2, ...size };
}

function midpointOf(piece: Piece): Point {
  return pointAt(piece, pieceLength(piece) / 2);
}

/** The point of `piece` that is `distance` from its start. */
function pointAt({ from, to }: Piece, distance: number): Point {
  const length = pieceLength({ from, to });
  return {
    x: from.x + ((to.x - from.x) / length) * distance,
    y: from.y + ((to.y - from.y) / length) * distance,
  };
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
  const middle = pieceLength(piece) / 2;
  const reach = middle - along(piece, size) / 2;
  const centres = [midpointOf(piece)];
  for (let offset = LABEL_STEP; offset <= reach; offset += LABEL_STEP) {
    centres.push(pointAt(piece, middle + offset), pointAt(piece, middle - offset));
  }
  return centres;
}

/** Whether `segment` runs through `box`, or within {@link LABEL_CLEARANCE} of it. */
function touches(box: Rect, { from, to }: Piece): boolean {
  return (
    Math.max(from.x, to.x) > box.x - LABEL_CLEARANCE &&
    Math.min(from.x, to.x) < box.x + box.width + LABEL_CLEARANCE &&
    Math.max(from.y, to.y) > box.y - LABEL_CLEARANCE &&
    Math.min(from.y, to.y) < box.y + box.height + LABEL_CLEARANCE
  );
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
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? size.width : size.height;
}
