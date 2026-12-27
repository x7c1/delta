import type { Point, Rect, Size } from './geometry';
import { LANE_FONT } from './measure';
import { segmentsOf } from './pieces';

/** Where a group's name goes in its frame, and the input it is typed in. */

/** The height of the strip at a frame's top that holds the name, px. */
export const GROUP_HEADER = 28;
/** The space between a name and the sides of its frame, px. */
export const NAME_INSET = 10;
/** The space kept between a name and an edge at its right, px. */
export const CLEARANCE = 12;
/** The same at its left, px: less, as the name is only {@link NAME_INSET} from the frame's side. */
const LEFT_CLEARANCE = 4;
/** The narrowest a name's input is where the frame has the room, px. */
const INPUT_WIDTH = 160;
/** What an input has on each side of its text, px (see `.delta-board-inline`). */
const INPUT_PADDING = 5;
/** The height of a name's input, px. */
const INPUT_HEIGHT = LANE_FONT.lineHeight + 4;

/** The box of a name of `size`: at the left of the strip at the top of the frame at `frame`. */
export function placeName(frame: Point, size: Size): Rect {
  return { x: frame.x + NAME_INSET, y: frame.y + (GROUP_HEADER - size.height) / 2, ...size };
}

/**
 * How far to the right what is in a frame has to go, in whole pixels, for each
 * of `routes` to pass its name at the right with {@link CLEARANCE} between them;
 * 0 when none comes near `name`.
 */
export function shiftPastName(name: Rect, routes: Iterable<readonly Point[]>): number {
  const left = name.x - LEFT_CLEARANCE;
  const right = name.x + name.width + CLEARANCE;
  const near = [...routes]
    .flatMap(segmentsOf)
    .filter(
      ({ from, to }) =>
        Math.max(from.y, to.y) > name.y &&
        Math.min(from.y, to.y) < name.y + name.height &&
        Math.max(from.x, to.x) > left &&
        Math.min(from.x, to.x) < right,
    )
    .map(({ from, to }) => Math.min(from.x, to.x));
  return near.length === 0 ? 0 : Math.ceil(right - Math.max(left, Math.min(...near)));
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
