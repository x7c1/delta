import { describe, expect, it } from 'vitest';
import { laneInputRect, laneNameRect } from './LaneBands';

describe('where a lane’s name goes', () => {
  it.each([60, 195, 900])('is the middle of a band %ipx wide, as is its input', (width) => {
    const band = { x: 40, y: 10, width, height: 300 };

    for (const { x, width: own } of [laneNameRect(band), laneInputRect(band)]) {
      expect(x + own / 2).toBe(band.x + band.width / 2);
    }
    expect(laneNameRect(band).width).toBeLessThanOrEqual(width);
  });

  it('is inside the band while it is edited, but for a band too narrow to type in', () => {
    const inputIn = (width: number) => laneInputRect({ x: 0, y: 0, width, height: 300 });

    expect(inputIn(195)).toMatchObject({ x: 8, width: 179 });
    expect(inputIn(60)).toMatchObject({ x: -18, width: 96 });
  });
});
