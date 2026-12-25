import type { Rect, Size } from './geometry';

/** The space between the menu and what it is beside, and the least from the pane's edge, px. */
const GAP = 4;
const MARGIN = 6;
/** The least height the menu gets, even where it then covers what it should not, px. */
const MIN_HEIGHT = 96;

/** Where a menu goes, from its trigger's top left corner, and the most room it has there, px. */
export interface MenuPlace {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

/**
 * Where a menu of `size`, opened from `trigger`, goes within `pane` so that it
 * hides neither the trigger nor `subject`, what it acts on: on the trigger's
 * side of `subject` when there is room, else past `subject` on the other side,
 * else on the side with more room, where it scrolls. All rectangles are in the
 * same coordinates.
 */
export function placeMenu(size: Size, trigger: Rect, subject: Rect, pane: Rect): MenuPlace {
  const above = Math.min(trigger.y, subject.y) - GAP;
  const below = Math.max(trigger.y + trigger.height, subject.y + subject.height) + GAP;
  const top = pane.y + MARGIN;
  const bottom = pane.y + pane.height - MARGIN;
  const room = { above: above - top, below: bottom - below };
  const near = trigger.y < subject.y ? 'above' : 'below';
  const far = near === 'above' ? 'below' : 'above';
  const side =
    room[near] >= size.height || (room[far] < size.height && room[near] >= room[far]) ? near : far;

  const maxHeight = Math.max(MIN_HEIGHT, room[side]);
  const height = Math.min(size.height, maxHeight);
  const y = Math.max(top, Math.min(side === 'above' ? above - height : below, bottom - height));
  const maxWidth = Math.max(0, pane.width - 2 * MARGIN);
  const right = pane.x + pane.width - MARGIN - Math.min(size.width, maxWidth);
  const x = Math.max(pane.x + MARGIN, Math.min(trigger.x, right));
  return { left: x - trigger.x, top: y - trigger.y, maxWidth, maxHeight };
}
