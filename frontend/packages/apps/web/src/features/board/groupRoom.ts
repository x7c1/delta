import type { Point, Rect, Size } from './geometry';
import type { Padding } from './graph';
import { segmentsOf } from './pieces';
import {
  cheapest,
  misshape,
  rowChoices,
  stacked,
  type Around,
  type Block,
  type Gap,
} from './groupRows';

/**
 * The room a frame keeps, beside what ELK lays out in it, for what is laid out
 * apart: all at the right, or all below. ELK is given it as wider padding. For
 * room at the right it is given a least height too, as the block can be higher
 * than what ELK lays out beside it.
 */
export interface Room {
  side: 'right' | 'below';
  /** What goes there. */
  block: Block;
  /** How much wider the frame's padding is for it. */
  right: number;
  bottom: number;
}

/** A frame as ELK placed it, before it has room for anything else. */
export interface OpenFrame {
  /** The size of what ELK laid out in it. */
  inner: Size;
  /** Where edges leave it downwards (see {@link exitsOf}). */
  exits: readonly Span[];
  /** The size of the frame around contents of a given size. */
  around: Around;
}

/** A stretch across a frame, from the left side of what is in it, px. */
export interface Span {
  from: number;
  to: number;
}

/**
 * The room for `sections` in `frame`, on the side and the rows that waste less
 * of the frame and bring it nearer to its best shape. With `rightOnly`, it is at
 * the right.
 */
export function roomFor(
  sections: readonly (readonly Block[])[],
  { inner, exits, around }: OpenFrame,
  gap: Gap,
  rightOnly = false,
): Room {
  const all = [...rowChoices(sections, gap)];
  const atRight = all.map((rows) => ({
    side: 'right' as const,
    rows,
    right: gap.x + rows.width,
    bottom: 0,
  }));
  const below = all.map((rows) => ({
    side: 'below' as const,
    rows,
    right: Math.max(0, clearOf(exits, rows.width, gap) + rows.width - inner.width),
    bottom: gap.y + rows.height,
  }));
  // Below, rows that could be longer without widening the frame only make it higher.
  const longest = below.filter(({ right }, index) => right > 0 || below[index + 1]?.right !== 0);
  const choices = rightOnly ? atRight : [...atRight, ...longest];
  const { side, rows, right, bottom } = cheapest(choices, (choice) => {
    const size = around({
      width: inner.width + choice.right,
      height: Math.max(inner.height + choice.bottom, choice.rows.height),
    });
    // What is in the frame is the same for every choice, so a larger one wastes more.
    return misshape(size) + Math.log(size.width * size.height);
  });
  return { side, block: stacked(rows, gap), right, bottom };
}

/** How far from the left a block of `width` can stand clear of all of `exits`: the least there is. */
function clearOf(exits: readonly Span[], width: number, gap: Gap): number {
  let left = 0;
  for (const { from, to } of [...exits].sort((a, b) => a.from - b.from)) {
    if (left + width + gap.x <= from) {
      break;
    }
    left = Math.max(left, to + gap.x);
  }
  return left;
}

/**
 * The stretches, from the left side of what is in `frame`, where routes run
 * through its lowest `depth` px, a strip in which nothing stands.
 */
export function exitsOf(
  frame: Rect,
  padding: Padding,
  depth: number,
  routes: Iterable<readonly Point[]>,
): Span[] {
  const bottom = frame.y + frame.height;
  const left = frame.x + padding.left;
  const isIn = (x: number) => x > frame.x && x < frame.x + frame.width;
  return [...routes].flatMap(segmentsOf).flatMap(({ from, to }) =>
    Math.max(from.y, to.y) > bottom - depth + 1 &&
    Math.min(from.y, to.y) < bottom - 1 &&
    (isIn(from.x) || isIn(to.x))
      ? [{ from: Math.min(from.x, to.x) - left, to: Math.max(from.x, to.x) - left }]
      : [],
  );
}

/**
 * Where the block of `room` goes in `frame`, which ELK placed with that room in
 * it; `null` when an edge leaves the frame so that there is no place for it.
 */
export function placeIn(
  room: Room,
  frame: Rect,
  padding: Padding,
  routes: Iterable<readonly Point[]>,
  gap: Gap,
): Point | null {
  const { block } = room;
  const right = frame.x + frame.width - padding.right;
  if (room.side === 'right') {
    return { x: right - block.width, y: frame.y + padding.top };
  }
  const depth = padding.bottom + room.bottom;
  const x =
    frame.x + padding.left + clearOf(exitsOf(frame, padding, depth, routes), block.width, gap);
  // Half a pixel: ELK rounds the frame's size.
  return x + block.width > right + 0.5
    ? null
    : { x, y: frame.y + frame.height - padding.bottom - block.height };
}
