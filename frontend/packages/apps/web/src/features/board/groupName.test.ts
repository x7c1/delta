import { describe, expect, it } from 'vitest';
import type { Point } from './geometry';
import {
  CLEARANCE,
  GROUP_HEADER,
  NAME_INSET,
  nameInputRect,
  placeName,
  shiftPastName,
} from './groupName';

const FRAME = { x: 100, y: 50, width: 200, height: 120 };
const NAME = { width: 60, height: 20 };
const LEFT = FRAME.x + NAME_INSET;

/** An edge straight down through the top of the frame at `x`. */
function down(x: number): Point[] {
  return [
    { x, y: 0 },
    { x, y: 100 },
  ];
}

describe('placeName', () => {
  it('stands at the left of the frame’s top', () => {
    const at = placeName(FRAME, NAME);

    expect(at).toMatchObject({ x: LEFT, ...NAME });
    expect(at.y).toBeGreaterThan(FRAME.y);
    expect(at.y + at.height).toBeLessThan(FRAME.y + GROUP_HEADER);
  });
});

describe('shiftPastName', () => {
  const name = placeName(FRAME, NAME);
  const right = LEFT + NAME.width;

  it('is 0 when every edge keeps clear of the name', () => {
    const below = [
      { x: 130, y: 200 },
      { x: 130, y: 90 },
    ];

    expect(shiftPastName(name, [])).toBe(0);
    expect(shiftPastName(name, [down(FRAME.x), down(right + CLEARANCE), below])).toBe(0);
  });

  it('takes the leftmost edge that comes near the name past it, with space between them', () => {
    expect(shiftPastName(name, [down(right + 5)])).toBe(CLEARANCE - 5);
    expect(shiftPastName(name, [down(right + 5), down(LEFT + 20.5), down(right + 50)])).toBe(
      Math.ceil(NAME.width - 20.5 + CLEARANCE),
    );
  });

  it('is no more than the name needs for an edge that runs across all of it', () => {
    const across = [
      { x: 0, y: name.y + 5 },
      { x: 400, y: name.y + 5 },
    ];

    expect(shiftPastName(name, [across])).toBeLessThan(NAME.width + 2 * CLEARANCE);
    expect(shiftPastName(name, [across])).toBeGreaterThanOrEqual(NAME.width + CLEARANCE);
  });
});

describe('nameInputRect', () => {
  const at = (x: number, width = NAME.width) => ({ x, y: 54, width, height: NAME.height });

  it('covers the name, wide enough to type in', () => {
    const { x, y, width, height } = nameInputRect(FRAME, at(LEFT));

    expect(x).toBeLessThan(LEFT);
    expect(width).toBeGreaterThan(NAME.width * 2);
    expect(y).toBeLessThan(54);
    expect(y + height).toBeGreaterThan(54 + NAME.height);
  });

  it.each([
    ['a name near the right side', FRAME, at(225)],
    ['the narrowest frame', { ...FRAME, width: 120 }, at(LEFT, 10)],
    ['a name that fills its frame', { ...FRAME, width: 290 }, at(LEFT, 270)],
  ])('stays within the frame, over %s', (_, frame, name) => {
    const input = nameInputRect(frame, name);

    expect(input.x).toBeGreaterThan(frame.x);
    expect(input.x + input.width).toBeLessThan(frame.x + frame.width);
    expect(input.x).toBeLessThanOrEqual(name.x);
    expect(input.x + input.width).toBeGreaterThanOrEqual(name.x + name.width);
  });
});
