import { COMMENT_BADGE_ABOVE, COMMENT_BADGE_REACH } from './badgeSize';
import type { Point, Rect, Size } from './geometry';
import { pieceLength, segmentsOf, unshared, type Piece } from './pieces';

/**
 * The places an edge's label can take along its route, on the line or beside
 * it, and which of them are good. Which of its good places a label gets, among
 * the other labels, is up to `labelAssignment.ts`.
 */

/**
 * The least space between a label's box and another edge's route, and between
 * the label and its own when it is beside it, px.
 */
export const LABEL_CLEARANCE = 4;
/** The least length of its own edge seen on either side of a label, px: enough for an arrowhead. */
export const LABEL_LEAD = 12;
/** The least space between two labels' boxes one above the other, and between a label and a node, px. */
export const LABEL_GAP = 2;
/**
 * The least space between a label beside its line and the lines of other
 * edges, px: clearly farther than from its own line ({@link LABEL_CLEARANCE}),
 * so that it is plain which edge it is of. Two labels one above the other, one
 * of them beside its line, are kept as far apart.
 */
export const LABEL_APART = 12;
/**
 * The least space between two labels side by side, px: room for the comment
 * badge that reaches out past the side of a label ({@link COMMENT_BADGE_REACH}),
 * and {@link LABEL_CLEARANCE} more, so that the badge never covers the label
 * beside its own at 100 % zoom. {@link LABEL_APART} alone would keep the two
 * from reading as one text.
 */
export const LABEL_SIDE_BY_SIDE = COMMENT_BADGE_REACH + LABEL_CLEARANCE;
/** How far apart the places tried for a label along a piece lie, px. */
export const LABEL_STEP = 4;
/** The rounding of a place's arithmetic, which must not make it too near something, px. */
const ROUNDING = 0.01;

/** A place for a label. */
export interface LabelPlace {
  box: Rect;
  /** Whether it is beside the edge's line rather than on it. */
  isBeside: boolean;
}

/** A straight run of a route with the box it covers: no width, or no height, across it. */
export interface BoxedPiece extends Piece {
  box: Rect;
}

/**
 * The runs of the route `points`. The boxes are worked out here, once: every
 * place tried for a label is checked against those of all the routes near it.
 */
export function boxedPieces(points: readonly Point[]): BoxedPiece[] {
  return segmentsOf(points).map(({ from, to }) => ({ from, to, box: boxOf({ from, to }) }));
}

/** What one label is placed among, but for the other labels. */
export interface LabelSurroundings {
  size: Size;
  /** The route of its own edge. */
  own: readonly BoxedPiece[];
  /** The routes of all the others. */
  others: readonly BoxedPiece[];
  nodes: readonly Rect[];
  /** The names of the groups. */
  names: readonly Rect[];
  /** The areas whose borders should not run through its text: frames of groups, and lanes' bands. */
  grounds: readonly Rect[];
}

/** A place, and how far along the route from its start the middle of it is. */
interface Candidate {
  box: Rect;
  distance: number;
}

/** A place on the line, with what is near enough to that part of it to matter there. */
interface PlaceAlong extends Candidate {
  /** The part of the route it is on. */
  piece: Piece;
  others: readonly BoxedPiece[];
  rects: readonly Rect[];
}

/**
 * The places on the line where the label covers no other edge, node or name,
 * the best first: nearest the start of the route, where a reader who follows
 * the edge comes from, but those across the border of a ground after all
 * others. `lead` or more of the part of the route it is on is seen on either
 * side of it.
 *
 * It is never on a part that another edge runs along: edges leaving one node
 * can share a trunk before they part, and a label there could belong to any.
 */
export function placesOnLine(
  surroundings: LabelSurroundings,
  lead: number,
): LabelPlace[] {
  const candidates = placesAlong(surroundings, lead).filter(
    ({ box, others, rects }) =>
      !others.some((piece) => comesNear(box, piece, LABEL_CLEARANCE)) &&
      !rects.some((rect) => isNear(box, rect, LABEL_GAP, LABEL_GAP)),
  );
  return bestFirst(candidates, surroundings.grounds).map((box) => ({ box, isBeside: false }));
}

/**
 * The places beside the line, {@link LABEL_CLEARANCE} from it, the best first
 * as in {@link placesOnLine}: left or right of a part that runs down, above or
 * below one that runs across. Only those where it stays plain which edge the
 * label is of: it covers nothing, its own line included, and every other edge
 * is {@link LABEL_APART} or more from it. (Other labels are kept as far above
 * and below it, and {@link LABEL_SIDE_BY_SIDE} to either side: see
 * {@link areTooClose}.)
 */
export function placesBesideLine(surroundings: LabelSurroundings): LabelPlace[] {
  const candidates = placesAlong(surroundings, 0)
    .flatMap((place) => toEitherSide(place.box, place.piece).map((box) => ({ ...place, box })))
    .filter(
      ({ box, others, rects }) =>
        !surroundings.own.some((piece) => comesNear(box, piece, LABEL_CLEARANCE)) &&
        !others.some((piece) => comesNear(box, piece, LABEL_APART)) &&
        !rects.some((rect) => isNear(box, rect, LABEL_CLEARANCE, LABEL_CLEARANCE)),
    );
  return bestFirst(candidates, surroundings.grounds).map((box) => ({ box, isBeside: true }));
}

/**
 * Whether two labels are too close to each other to be told apart, to tell
 * which edge each is of, or for the comment badge of one to keep off the other.
 * One above the other, they are kept {@link LABEL_GAP} apart, or
 * {@link LABEL_APART} when either is beside its line. Side by side, they are
 * kept {@link LABEL_SIDE_BY_SIDE} apart: also when one is a little above the
 * other, as long as the badge, which reaches {@link COMMENT_BADGE_ABOVE} above
 * its label's top, would reach the other's height. That asks for no more
 * height between labels one above the other.
 */
export function areTooClose(a: LabelPlace, b: LabelPlace): boolean {
  const down = a.isBeside || b.isBeside ? LABEL_APART : LABEL_GAP;
  const isAbove =
    a.box.x + ROUNDING < b.box.x + b.box.width && b.box.x + ROUNDING < a.box.x + a.box.width;
  return isAbove
    ? isNear(a.box, b.box, 0, down)
    : isNear(a.box, b.box, LABEL_SIDE_BY_SIDE, Math.max(down, COMMENT_BADGE_ABOVE));
}

/**
 * On which side of a label's `box` the line of its edge runs, `points` being
 * the route, when the label is beside it (see {@link placesBesideLine}); `null`
 * when it is on it.
 */
export function sideOfLine(
  box: Rect,
  points: readonly Point[],
): 'left' | 'right' | 'above' | 'below' | null {
  const route = boxedPieces(points);
  if (route.some((piece) => comesNear(box, piece, 0))) {
    return null;
  }
  const strips = {
    left: { ...box, x: box.x - LABEL_CLEARANCE, width: LABEL_CLEARANCE },
    right: { ...box, x: box.x + box.width, width: LABEL_CLEARANCE },
    above: { ...box, y: box.y - LABEL_CLEARANCE, height: LABEL_CLEARANCE },
    below: { ...box, y: box.y + box.height, height: LABEL_CLEARANCE },
  };
  // The line runs down the far border of its strip.
  const isIn = (strip: Rect) => route.some((piece) => comesNear(strip, piece, 2 * ROUNDING));
  return (['left', 'right', 'above', 'below'] as const).find((side) => isIn(strips[side])) ?? null;
}

/**
 * The place for the label of an edge from a node to itself; `undefined` for any
 * other edge. Such an edge runs so close to its node that a label on it would
 * cover the node, so the label goes beside it, on the side away from the node,
 * where every layout keeps room for it.
 */
export function besideLoop({ own, nodes, size }: LabelSurroundings): LabelPlace | undefined {
  const [start, end] = [own[0].from, own[own.length - 1].to];
  if (!nodes.some((rect) => isOn(start, rect) && isOn(end, rect))) {
    return undefined;
  }
  const out = own[0].to.x;
  const aside = LABEL_CLEARANCE + size.width / 2;
  const x = out < start.x ? out - aside : out + aside;
  return { box: boxAt({ x, y: (start.y + end.y) / 2 }, size), isBeside: true };
}

/**
 * Where a label goes that has no good place: on its line, at the middle of the
 * longest part of its route that no other runs along and that is long enough
 * for it, or of the longest one when none is.
 * When the whole route is shared, it goes at the middle of the last segment, the
 * one entering the target. When something in `taken` or a name is there, it slides along
 * that part, nearest the middle first, then tries the other parts. Only when every
 * place is taken does it go where it would have gone, over what is there.
 */
export function leastBad(
  { own, others, size, names, grounds }: LabelSurroundings,
  taken: readonly LabelPlace[],
): LabelPlace {
  const free = own.flatMap((segment) => unshared(segment, others));
  const fits = (piece: Piece) => pieceLength(piece) >= along(piece, size);
  const pieces = [
    ...byLength(free.filter(fits)),
    ...byLength(free.filter((piece) => !fits(piece))),
  ];
  const chosen = pieces.length === 0 ? [own[own.length - 1]] : pieces;
  const places = chosen
    .flatMap((piece) => centresAlong(piece, size))
    .map((centre): LabelPlace => ({ box: boxAt(centre, size), isBeside: false }))
    .filter(
      (place) =>
        !taken.some((other) => areTooClose(place, other)) &&
        !names.some((name) => isNear(place.box, name, LABEL_GAP, LABEL_GAP)),
    );
  return (
    places.find(({ box }) => isWithinGrounds(box, grounds)) ??
    places[0] ?? { box: boxAt(midpointOf(chosen[0]), size), isBeside: false }
  );
}

/** The boxes of `candidates`, the nearest the start first, those across a border of `grounds` last. */
function bestFirst(candidates: readonly Candidate[], grounds: readonly Rect[]): Rect[] {
  const boxes = [...candidates].sort((a, b) => a.distance - b.distance).map(({ box }) => box);
  return grounds.length === 0
    ? boxes
    : [
        ...boxes.filter((box) => isWithinGrounds(box, grounds)),
        ...boxes.filter((box) => !isWithinGrounds(box, grounds)),
      ];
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
 * The places for a label centred on the parts of its route that no other runs
 * along, {@link LABEL_STEP} apart, each with `lead` or more of its part left on
 * either side.
 */
function placesAlong(
  { size, own, others, nodes, names }: LabelSurroundings,
  lead: number,
): PlaceAlong[] {
  const rects = [...nodes, ...names];
  const places: PlaceAlong[] = [];
  let before = 0;
  for (const segment of own) {
    // As far from the segment as a label beside it reaches, and is kept clear.
    const reach = Math.max(size.width, size.height) + LABEL_CLEARANCE + LABEL_APART;
    const near = {
      others: others.filter((piece) => comesNear(segment.box, piece, reach)),
      rects: rects.filter((rect) => isNear(segment.box, rect, reach, reach)),
    };
    for (const piece of unshared(segment, near.others)) {
      const [low, high] = [piece.from, piece.to]
        .map((end) => pieceLength({ from: segment.from, to: end }))
        .sort((a, b) => a - b);
      const aside = along(piece, size) / 2 + lead;
      for (let at = low + aside; at <= high - aside; at += LABEL_STEP) {
        const box = boxAt(pointAt(segment, at), size);
        places.push({ box, distance: before + at, piece, ...near });
      }
    }
    before += pieceLength(segment);
  }
  return places;
}

/**
 * `box`, centred on `piece`, moved off it to either side: to the right before
 * the left, and above before below, which leaves the top right of the label, where
 * its edge's comment badge goes, off the line (see `edgeBadge.ts`). None for
 * a slanted piece, which has no such sides.
 */
function toEitherSide(box: Rect, { from, to }: Piece): Rect[] {
  if (from.x === to.x) {
    const aside = box.width / 2 + LABEL_CLEARANCE;
    return [aside, -aside].map((by) => ({ ...box, x: box.x + by }));
  }
  if (from.y === to.y) {
    const aside = box.height / 2 + LABEL_CLEARANCE;
    return [-aside, aside].map((by) => ({ ...box, y: box.y + by }));
  }
  return [];
}

function boxAt(centre: Point, size: Size): Rect {
  const { width, height } = size;
  return { x: centre.x - width / 2, y: centre.y - height / 2, width, height };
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

/** Whether `piece` runs through `box`, or less than `clearance` from it. */
function comesNear(box: Rect, piece: BoxedPiece, clearance: number): boolean {
  return isNear(box, piece.box, clearance, clearance);
}

function boxOf({ from, to }: Piece): Rect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(from.x - to.x),
    height: Math.abs(from.y - to.y),
  };
}

/** Whether two boxes overlap, or lie less than `across` and `down` apart. */
function isNear(a: Rect, b: Rect, across: number, down: number): boolean {
  return (
    a.x + ROUNDING < b.x + b.width + across &&
    b.x + ROUNDING < a.x + a.width + across &&
    a.y + ROUNDING < b.y + b.height + down &&
    b.y + ROUNDING < a.y + a.height + down
  );
}

/** Whether `box` lies across no border of `grounds`, partly in one and partly not. */
function isWithinGrounds(box: Rect, grounds: readonly Rect[]): boolean {
  return !grounds.some((ground) => straddles(box, ground));
}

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

/** How much of `piece` a label of `size` takes up along it. */
function along({ from, to }: Piece, size: Size): number {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? size.width : size.height;
}
