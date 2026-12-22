import { describe, expect, it } from 'vitest';
import { halfway } from './drawing';

describe('halfway', () => {
  it('finds the point halfway along the route and the way its segment runs', () => {
    // Down 100, then right 40: halfway (70 along) is on the vertical run.
    expect(halfway([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 40, y: 100 }])).toEqual({
      point: { x: 0, y: 70 },
      horizontal: false,
    });
    // Down 20, then right 100: halfway (60 along) is on the horizontal run.
    expect(halfway([{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 100, y: 20 }])).toEqual({
      point: { x: 40, y: 20 },
      horizontal: true,
    });
  });
});
