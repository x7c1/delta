import { describe, expect, it } from 'vitest';
import type { Point } from './geometry';
import { NAME_INSET, nameInputRect, placeName } from './groupName';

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
  it('stands at the left of the frame’s top, beside an edge that does not cross it', () => {
    const at = placeName(FRAME, NAME, [
      down(250),
      down(20),
      [
        { x: 130, y: 200 },
        { x: 130, y: 90 },
      ],
    ]);

    expect(at).toMatchObject({ x: LEFT, ...NAME });
    expect(at.y).toBeGreaterThan(FRAME.y);
  });

  it('goes to the first place to the right that no edge crosses', () => {
    const at = placeName(FRAME, NAME, [down(180), down(130), down(280)]);

    expect(at.x).toBeGreaterThan(180);
    expect(at.x).toBeLessThan(190);
  });

  it('stays at the left when an edge crosses every place', () => {
    expect(placeName(FRAME, NAME, [down(150), down(200), down(250)]).x).toBe(LEFT);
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
    ['a name moved to the right', FRAME, at(225)],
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
