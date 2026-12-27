import { describe, expect, it } from 'vitest';
import type { Point } from './geometry';
import { NAME_INSET, placeName } from './groupName';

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
