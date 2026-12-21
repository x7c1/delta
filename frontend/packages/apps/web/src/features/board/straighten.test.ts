import { describe, expect, it } from 'vitest';
import type { Point, Rect } from './geometry';
import { straightenJogs, type EdgeEnds } from './straighten';

/** Straighten `routes` among `nodes`; an edge not in `ends` runs from `a` to `b`. */
function straighten(
  nodes: Record<string, Rect>,
  routes: Record<string, Point[]>,
  ends: Record<string, EdgeEnds> = {},
): Record<string, Point[]> {
  const edgeEnds = new Map(
    Object.keys(routes).map((id) => [id, ends[id] ?? { source: 'a', target: 'b' }]),
  );
  return Object.fromEntries(
    straightenJogs(new Map(Object.entries(nodes)), new Map(Object.entries(routes)), edgeEnds),
  );
}

describe('straightenJogs', () => {
  it('slides the start along its node to remove a jog at the start', () => {
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 0, y: 100, width: 100, height: 40 },
    };
    const e = [{ x: 50, y: 40 }, { x: 50, y: 70 }, { x: 53, y: 70 }, { x: 53, y: 100 }];

    expect(straighten(nodes, { e }).e).toEqual([{ x: 53, y: 40 }, { x: 53, y: 100 }]);
  });

  it('slides the end along its node to remove a jog at the end', () => {
    // The first bend is a wide turn; only the last one is a jog.
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 200, y: 100, width: 100, height: 40 },
    };
    const e = [
      { x: 50, y: 40 }, { x: 50, y: 60 }, { x: 247, y: 60 },
      { x: 247, y: 80 }, { x: 250, y: 80 }, { x: 250, y: 100 },
    ];

    expect(straighten(nodes, { e }).e).toEqual([
      { x: 50, y: 40 }, { x: 50, y: 60 }, { x: 247, y: 60 }, { x: 247, y: 100 },
    ]);
  });

  it('leaves a route whose endpoint would come within 8 px of its side’s end', () => {
    // The start would move to x = 93, 7 px from a's right end; the end to
    // x = 90, 5 px from b's left end.
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 85, y: 100, width: 100, height: 40 },
    };
    const e = [{ x: 90, y: 40 }, { x: 90, y: 70 }, { x: 93, y: 70 }, { x: 93, y: 100 }];

    expect(straighten(nodes, { e }).e).toEqual(e);
  });

  it('leaves a route whose endpoint would land on another edge’s endpoint', () => {
    // `f` leaves a where `e`'s start would move to; `e`'s end cannot move,
    // as x = 50 is 5 px from b's left end.
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 45, y: 100, width: 100, height: 40 },
      c: { x: 200, y: 100, width: 100, height: 40 },
    };
    const e = [{ x: 50, y: 40 }, { x: 50, y: 70 }, { x: 53, y: 70 }, { x: 53, y: 100 }];
    const f = [{ x: 53, y: 40 }, { x: 53, y: 60 }, { x: 250, y: 60 }, { x: 250, y: 100 }];

    const result = straighten(nodes, { e, f }, { f: { source: 'a', target: 'c' } });

    expect(result.e).toEqual(e);
    expect(result.f).toEqual(f);
  });

  it('leaves a route whose straightened run would cross another node', () => {
    // `n` sits beside the run before the jog, across the line after it.
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 45, y: 200, width: 100, height: 40 },
      n: { x: 52, y: 45, width: 20, height: 10 },
    };
    const e = [{ x: 50, y: 40 }, { x: 50, y: 60 }, { x: 53, y: 60 }, { x: 53, y: 200 }];

    expect(straighten(nodes, { e }).e).toEqual(e);
  });

  it('leaves a turn 8 px or wider', () => {
    const nodes = {
      a: { x: 0, y: 0, width: 100, height: 40 },
      b: { x: 0, y: 100, width: 100, height: 40 },
    };
    const e = [{ x: 40, y: 40 }, { x: 40, y: 70 }, { x: 48, y: 70 }, { x: 48, y: 100 }];

    expect(straighten(nodes, { e }).e).toEqual(e);
  });
});
