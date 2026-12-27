import type { Point, Rect, Size } from './geometry';
import { LANE_FONT } from './measure';
import { segmentsOf } from './pieces';

/** Where a group's name goes in its frame, and the input it is typed in. */

/** The height of the strip at a frame's top that holds the name, px. */
export const GROUP_HEADER = 28;
/** The space between a name and the sides of its frame, px. */
export const NAME_INSET = 10;
/** The space kept between a name and an edge beside it, px. */
const EDGE_GAP = 4;
/** The narrowest a name's input is where the frame has the room, px. */
const INPUT_WIDTH = 160;
/** What an input has on each side of its text, px (see `.delta-board-inline`). */
const INPUT_PADDING = 5;
/** The height of a name's input, px. */
const INPUT_HEIGHT = LANE_FONT.lineHeight + 4;

/**
 * The box of a name of `size` in the strip at the top of `frame`: at its left,
 * or, where one of `routes` crosses it there, at the first place to the right
 * that none does. At the left all the same when there is no such place; the
 * name is then drawn over the edge.
 */
export function placeName(
  frame: Rect,
  size: Size,
  routes: Iterable<readonly Point[]>,
): Rect {
  const left = frame.x + NAME_INSET;
  const last = frame.x + frame.width - NAME_INSET - size.width;
  const y = frame.y + (GROUP_HEADER - size.height) / 2;

  // How far across each edge reaches in the strip, from left to right.
  const taken = [...routes]
    .flatMap(segmentsOf)
    .filter(
      ({ from, to }) =>
        Math.max(from.y, to.y) > y && Math.min(from.y, to.y) < y + size.height,
    )
    .map(({ from, to }) => ({ min: Math.min(from.x, to.x), max: Math.max(from.x, to.x) }))
    .sort((a, b) => a.min - b.min);
  let x = left;
  for (const { min, max } of taken) {
    if (min < x + size.width + EDGE_GAP && max > x - EDGE_GAP) {
      x = max + EDGE_GAP;
    }
  }
  return { x: x <= last ? x : left, y, ...size };
}

/**
 * Where the name at `name` in `frame` is typed: over it, its text starting where
 * the name's does, unless an input that is wide enough to type in would then
 * reach past the frame's right side; it is then moved to the left just enough.
 */
export function nameInputRect(frame: Rect, name: Rect): Rect {
  const room = frame.width - NAME_INSET;
  const width = Math.min(room, Math.max(INPUT_WIDTH, name.width + 2 * INPUT_PADDING));
  const last = frame.x + frame.width - NAME_INSET / 2 - width;
  return {
    x: Math.min(name.x - INPUT_PADDING, last),
    y: name.y + (name.height - INPUT_HEIGHT) / 2,
    width,
    height: INPUT_HEIGHT,
  };
}
