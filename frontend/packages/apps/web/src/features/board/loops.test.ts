import { describe, expect, it } from 'vitest';
import { LABEL_CLEARANCE } from './labelPlaces';
import { loopRoutes, loopsOf, reachOf } from './loops';

/** Edges from a node to itself: the room they keep, and their routes. */

describe('loopsOf', () => {
  it('runs each loop 16 px beyond the one within it and its label', () => {
    const loops = loopsOf([
      { id: 'a', label: { width: 30, height: 12 } },
      { id: 'b', label: undefined },
      { id: 'c', label: { width: 20, height: 12 } },
    ]);
    expect(loops).toEqual([
      { id: 'a', out: 16, reach: 16 + LABEL_CLEARANCE + 30 },
      { id: 'b', out: 16 + LABEL_CLEARANCE + 30 + 16, reach: 16 + LABEL_CLEARANCE + 30 + 16 },
      {
        id: 'c',
        out: 16 + LABEL_CLEARANCE + 30 + 32,
        reach: 16 + LABEL_CLEARANCE + 30 + 32 + LABEL_CLEARANCE + 20,
      },
    ]);
    expect(reachOf(loops)).toBe(16 + LABEL_CLEARANCE + 30 + 32 + LABEL_CLEARANCE + 20);
  });

  it('keeps no room without loops', () => {
    expect(reachOf(loopsOf([]))).toBe(0);
  });
});

describe('loopRoutes', () => {
  const rect = { x: 100, y: 40, width: 80, height: 30 };

  it('draws a loop 16 px out on the right, leaving low and coming back in above', () => {
    const [[id, points]] = loopRoutes(rect, loopsOf([{ id: 'a', label: undefined }]), 'right');
    expect(id).toBe('a');
    expect(points).toEqual([
      { x: 180, y: 60 },
      { x: 196, y: 60 },
      { x: 196, y: 50 },
      { x: 180, y: 50 },
    ]);
  });

  it('draws it 16 px out on the left', () => {
    const [[, points]] = loopRoutes(rect, loopsOf([{ id: 'a', label: undefined }]), 'left');
    expect(points.map(({ x }) => x)).toEqual([100, 84, 84, 100]);
  });
});
