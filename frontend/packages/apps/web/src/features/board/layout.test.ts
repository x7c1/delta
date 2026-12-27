import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Board, BoardEdge } from '@delta/wire-gen';
import {
  LAYOUT_ENGINE,
  LAYOUT_TIMEOUT_MS,
  LayoutTimeoutError,
  drawingBounds,
  elkLayout,
  keptLayout,
  layout,
  placeLabels,
  previousFromKept,
  setLayoutEngineFactory,
  type BoardLayout,
  type BoardSizes,
  type LayoutEngine,
  type Point,
  type Rect,
  type Size,
} from './layout';
import { stalledEngines } from './layout.testkit';

/** A board from node ids and `from>to` edges, each node labelled by its id. */
function board(ids: string[], edges: string[]): Board {
  return {
    id: 'b-test',
    title: 'Test',
    groups: [],
    lanes: [],
    nodes: ids.map((id) => ({ id, label: id, note: null, lane: null, group: null })),
    edges: edges.map((pair, index): BoardEdge => {
      const [from, to] = pair.split('>');
      return { id: `e-${index}`, from, to, label: null };
    }),
  };
}

/** `nodes` as the sizes of a board with no labels, no lanes and no groups. */
function nodeSizes(nodes: Map<string, Size>): BoardSizes {
  return { nodes, edgeLabels: new Map(), laneNames: new Map(), groupNames: new Map() };
}

function sizes(subject: Board): BoardSizes {
  return nodeSizes(
    new Map(
      subject.nodes.map((node, index) => [
        node.id,
        // Varied widths, so placement is not trivially symmetric.
        { width: 80 + (index % 3) * 30, height: 36 },
      ]),
    ),
  );
}

/**
 * A chain with two branches, ten nodes: a > b > c > d > e, with c > f > g
 * branching off the middle and a > h > i > j beside the chain.
 */
const CHAIN_AND_BRANCH = board(
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
  ['a>b', 'b>c', 'c>d', 'd>e', 'c>f', 'f>g', 'a>h', 'h>i', 'i>j'],
);

/** Nodes whose top-left corner moved by more than `threshold` pixels. */
function moved(before: BoardLayout, after: BoardLayout, threshold: number) {
  return [...before.nodes].filter(([id, rect]) => {
    const next = after.nodes.get(id);
    return (
      next !== undefined &&
      Math.hypot(next.x - rect.x, next.y - rect.y) > threshold
    );
  });
}

describe('layout', () => {
  it('places every node at its size and routes every edge', async () => {
    const subject = CHAIN_AND_BRANCH;
    const measured = sizes(subject);

    const result = await layout(subject, measured, null);

    for (const node of subject.nodes) {
      const rect = result.nodes.get(node.id);
      expect(rect, node.id).toBeDefined();
      expect(rect).toMatchObject(measured.nodes.get(node.id) ?? {});
    }
    for (const edge of subject.edges) {
      const route = result.edges.get(edge.id) ?? [];
      expect(route.length, edge.id).toBeGreaterThanOrEqual(2);
    }
  });

  it('lays out top to bottom: an edge’s target sits below its source', async () => {
    const subject = board(['top', 'bottom'], ['top>bottom']);

    const result = await layout(subject, sizes(subject), null);

    const top = result.nodes.get('top');
    const bottom = result.nodes.get('bottom');
    expect(top && bottom && bottom.y > top.y + top.height).toBe(true);
  });

  it('routes edges orthogonally', async () => {
    const result = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    for (const route of result.edges.values()) {
      for (let index = 1; index < route.length; index += 1) {
        const [a, b] = [route[index - 1], route[index]];
        expect(a.x === b.x || a.y === b.y).toBe(true);
      }
    }
  });

  it('lays the same board out the same way every time', async () => {
    const one = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    const two = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    expect([...two.nodes]).toEqual([...one.nodes]);
  });

  it('moves nothing when an unedited board is laid out again from its layout', async () => {
    const first = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    const again = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), first);

    expect([...again.nodes]).toEqual([...first.nodes]);
    expect([...again.edges]).toEqual([...first.edges]);
  });

  /**
   * A diamond with a shortcut, a > b > d, a > c > d and a > d, grown by a
   * node below it. Laid out with every node held where the diamond's first
   * layout put it, the grown board has four routes crossing.
   */
  const DIAMOND = board(['a', 'b', 'c', 'd'], ['a>b', 'a>c', 'a>d', 'b>d', 'c>d']);
  const GROWN_DIAMOND = board(
    ['a', 'b', 'c', 'd', 'e'],
    ['a>b', 'a>c', 'a>d', 'b>d', 'c>d', 'd>e'],
  );

  it('routes an edited board afresh, with no two routes crossing', async () => {
    const first = await layout(DIAMOND, sizes(DIAMOND), null);
    expect(crossings(first.edges)).toEqual([]);

    const second = await layout(GROWN_DIAMOND, sizes(GROWN_DIAMOND), first);

    expect(crossings(second.edges)).toEqual([]);
  });

  it('shifts the new layout so the nodes both share move by a median of zero', async () => {
    const first = await layout(DIAMOND, sizes(DIAMOND), null);
    // Somewhere else than ELK's origin, so the shift has work to do.
    const previous: BoardLayout = {
      nodes: new Map(
        [...first.nodes].map(([id, rect]) => [id, { ...rect, x: rect.x + 40, y: rect.y + 24 }]),
      ),
      edges: new Map(),
      lanes: new Map(),
      groups: new Map(),
    };

    const second = await layout(GROWN_DIAMOND, sizes(GROWN_DIAMOND), previous);

    const shared = [...previous.nodes].map(([id, before]) => {
      const after = second.nodes.get(id) as Rect;
      return { dx: after.x - before.x, dy: after.y - before.y };
    });
    expect(shared).toHaveLength(4);
    expect(median(shared.map(({ dx }) => dx))).toBeCloseTo(0, 6);
    expect(median(shared.map(({ dy }) => dy))).toBeCloseTo(0, 6);
  });
});

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Every place where a horizontal run of one route crosses a vertical run of
 * another, strictly inside both: routes that meet at a shared node's side, or
 * run along each other, do not cross.
 */
function crossings(edges: ReadonlyMap<string, readonly Point[]>): string[] {
  const runs = [...edges].map(
    ([id, route]) =>
      [id, route.slice(1).map((to, index) => [route[index], to] as const)] as const,
  );
  const inside = (value: number, a: number, b: number) =>
    value > Math.min(a, b) && value < Math.max(a, b);
  const found: string[] = [];
  for (const [one, oneRuns] of runs) {
    for (const [other, otherRuns] of runs) {
      if (one === other) {
        continue;
      }
      for (const [h1, h2] of oneRuns) {
        for (const [v1, v2] of otherRuns) {
          const horizontal = h1.y === h2.y && h1.x !== h2.x;
          const vertical = v1.x === v2.x && v1.y !== v2.y;
          if (
            horizontal &&
            vertical &&
            inside(v1.x, h1.x, h2.x) &&
            inside(h1.y, v1.y, v2.y)
          ) {
            found.push(`${one} × ${other} at (${v1.x}, ${h1.y})`);
          }
        }
      }
    }
  }
  return found;
}

/** Every horizontal run of a route narrower than 8 px, as `edge id: width`. */
function jogs(edges: ReadonlyMap<string, readonly Point[]>): string[] {
  return [...edges].flatMap(([id, route]) =>
    route.slice(1).flatMap((point, index) => {
      const width = Math.abs(point.x - route[index].x);
      return point.y === route[index].y && width > 0 && width < 8
        ? [`${id}: ${width}`]
        : [];
    }),
  );
}

describe('straightening edge jogs', () => {
  it('leaves no jog narrower than 8 px, and moves no node', async () => {
    // ELK leaves `n2>n4` (`e-1`) with a jog of 1 px here.
    const subject = board(['n0', 'n1', 'n2', 'n3', 'n4'], ['n2>n3', 'n2>n4', 'n3>n4']);
    const widths = [80, 120, 110, 70, 150];
    const measured = nodeSizes(
      new Map(
        subject.nodes.map((node, index) => [node.id, { width: widths[index], height: 36 }]),
      ),
    );

    const raw = await elkLayout(subject, measured, null);
    const result = await layout(subject, measured, null);

    // ELK's own result has the jog this guards against.
    expect(jogs(raw.edges)).not.toEqual([]);
    expect(jogs(result.edges)).toEqual([]);
    expect([...result.nodes]).toEqual([...raw.nodes]);
  });

  it('changes nothing in a layout that has no jog', async () => {
    const raw = await elkLayout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    expect(jogs(raw.edges)).toEqual([]);

    const result = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    expect(result).toEqual(raw);
  });
});

describe('kept layouts', () => {
  /** A layout through the JSON it is kept as, and back. */
  function roundTrip(placed: BoardLayout): BoardLayout | null {
    return previousFromKept(
      LAYOUT_ENGINE,
      JSON.parse(JSON.stringify(keptLayout(placed))) as unknown,
    );
  }

  it('keeps each node’s rectangle and nothing else', async () => {
    const placed = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    const kept = keptLayout(placed);

    expect(Object.keys(kept)).toEqual(['nodes']);
    expect(Object.keys(kept.nodes).sort()).toEqual(
      CHAIN_AND_BRANCH.nodes.map((node) => node.id).sort(),
    );
    expect(roundTrip(placed)?.nodes).toEqual(placed.nodes);
  });

  it('moves no node when an unchanged board starts from its kept layout', async () => {
    const first = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    const again = await layout(
      CHAIN_AND_BRANCH,
      sizes(CHAIN_AND_BRANCH),
      roundTrip(first),
    );

    expect(moved(first, again, 0.5)).toEqual([]);
  });

  it('ignores a layout kept under another engine', () => {
    expect(previousFromKept('another/1', { nodes: {} })).toBeNull();
    // Earlier versions of this engine: their nodes are no anchor for this one.
    for (const engine of [
      'elk-layered/1',
      'elk-layered-lanes/1',
      'elk-layered-groups/1',
      'elk-layered-wrapped-groups/1',
      'elk-layered-wrapped-groups/2',
    ]) {
      expect(
        previousFromKept(engine, { nodes: { a: { x: 0, y: 0, width: 1, height: 1 } } }),
      ).toBeNull();
    }
  });

  it.each([
    ['not an object', []],
    ['no nodes', {}],
    ['nodes not an object', { nodes: [] }],
    ['a node not a rectangle', { nodes: { a: [0, 0, 10, 10] } }],
    ['a coordinate not a number', { nodes: { a: { x: '0', y: 0, width: 1, height: 1 } } }],
    ['a size below zero', { nodes: { a: { x: 0, y: 0, width: -1, height: 1 } } }],
  ])('ignores a malformed layout: %s', (_, kept) => {
    expect(previousFromKept(LAYOUT_ENGINE, kept)).toBeNull();
  });
});

describe('placeLabels', () => {
  /** Whether two boxes overlap; boxes that only touch do not. */
  function overlaps(a: Rect, b: Rect): boolean {
    return (
      a.x < b.x + b.width &&
      b.x < a.x + a.width &&
      a.y < b.y + b.height &&
      b.y < a.y + a.height
    );
  }
  const centre = (box: Rect | undefined) =>
    box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const size = { width: 40, height: 16 };

  it('keeps labels off the trunk two edges share, each on its own segments', () => {
    // Both leave (100, 40) down a shared trunk to y = 80, then part left and
    // right and go down to their targets at y = 200.
    const edges = new Map([
      ['left', [
        { x: 100, y: 40 }, { x: 100, y: 80 }, { x: 20, y: 80 }, { x: 20, y: 200 },
      ]],
      ['right', [
        { x: 100, y: 40 }, { x: 100, y: 80 }, { x: 180, y: 80 }, { x: 180, y: 200 },
      ]],
    ]);

    const boxes = placeLabels(edges, new Map([['left', size], ['right', size]]));

    // Each on its own vertical run, the longest piece no other route shares.
    expect(centre(boxes.get('left'))).toEqual({ x: 20, y: 140 });
    expect(centre(boxes.get('right'))).toEqual({ x: 180, y: 140 });
    // The shared trunk, x = 100 from y 40 to 80, a stroke's width wide.
    const trunk: Rect = { x: 99, y: 40, width: 2, height: 40 };
    for (const box of boxes.values()) {
      expect(overlaps(box, trunk)).toBe(false);
    }
    expect(overlaps(boxes.get('left') as Rect, boxes.get('right') as Rect)).toBe(false);
  });

  it('slides a label along its piece off one placed before it', () => {
    // Two horizontal runs 6 apart: both labels' places, at the runs' middles,
    // would overlap.
    const edges = new Map([
      ['upper', [{ x: 0, y: 80 }, { x: 200, y: 80 }]],
      ['lower', [{ x: 0, y: 86 }, { x: 200, y: 86 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['upper', size], ['lower', size]]));

    expect(centre(boxes.get('upper'))).toEqual({ x: 100, y: 80 });
    const lower = boxes.get('lower') as Rect;
    expect(overlaps(lower, boxes.get('upper') as Rect)).toBe(false);
    // Still on its own run, as near the middle as it can be.
    expect(lower.y + lower.height / 2).toBe(86);
    expect(Math.abs(lower.x + lower.width / 2 - 100)).toBeLessThanOrEqual(44);
  });

  it('tries the other free pieces when its own is taken, and overlaps only when all are', () => {
    // `b`'s longest run lies just under `a`'s, whose label takes every place
    // along it; its shorter vertical run is free.
    const edges = new Map([
      ['a', [{ x: 0, y: 0 }, { x: 60, y: 0 }]],
      ['b', [{ x: 0, y: 4 }, { x: 60, y: 4 }, { x: 60, y: 44 }]],
      ['c', [{ x: 200, y: 0 }, { x: 240, y: 0 }]],
      ['d', [{ x: 200, y: 2 }, { x: 240, y: 2 }]],
    ]);
    const sizes = new Map([['a', size], ['b', size], ['c', size], ['d', size]]);

    const boxes = placeLabels(edges, sizes);

    expect(overlaps(boxes.get('a') as Rect, boxes.get('b') as Rect)).toBe(false);
    expect(centre(boxes.get('b'))).toEqual({ x: 60, y: 24 });
    // `d` has nowhere else to go, so it takes its own place over `c`'s label.
    expect(centre(boxes.get('d'))).toEqual({ x: 220, y: 2 });
  });

  describe('on a board with groups', () => {
    // An edge down through the frame's top at y = 40; its middle is at y = 50.
    const edges = new Map([['e', [{ x: 50, y: 0 }, { x: 50, y: 100 }]]]);
    const frame = { x: 0, y: 40, width: 200, height: 200 };
    const placedWith = (name: Rect, labelHeight = 16) =>
      placeLabels(edges, new Map([['e', { width: 40, height: labelHeight }]]), {
        lanes: new Map(),
        groups: new Map([['g', { frame, name }]]),
      }).get('e') as Rect;
    const beside = { x: 100, y: 44, width: 40, height: 20 };

    it('leaves a label where it is when that is clear of names and borders', () => {
      expect(centre(placedWith(beside))).toEqual({ x: 50, y: 50 });
    });

    it('slides a label off a frame’s border', () => {
      // 24 high about y = 50, it would reach over the border by 2.
      expect(centre(placedWith(beside, 24))).toEqual({ x: 50, y: 54 });
    });

    it('slides a label off a group’s name, and over it only when nothing else is left', () => {
      const name = { x: 40, y: 44, width: 40, height: 20 };
      expect(overlaps(placedWith(name), name)).toBe(false);
      expect(centre(placedWith({ ...frame, y: 0 }))).toEqual({ x: 50, y: 50 });
    });
  });

  it('prefers a free piece the label fits along over a longer one it does not', () => {
    // A horizontal run 30 long (too short for a label 40 wide) and a vertical
    // run 20 long (long enough for one 16 high).
    const edges = new Map([
      ['e', [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    expect(centre(boxes.get('e'))).toEqual({ x: 30, y: 10 });
  });

  it('puts the label of a route no other edge touches on that route', () => {
    const edges = new Map([
      ['e', [{ x: 50, y: 40 }, { x: 50, y: 60 }, { x: 150, y: 60 }, { x: 150, y: 100 }]],
      ['apart', [{ x: 400, y: 0 }, { x: 400, y: 300 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['e', size]]));

    // The horizontal run is the longest and fits the label.
    expect(centre(boxes.get('e'))).toEqual({ x: 100, y: 60 });
    expect(boxes.has('apart')).toBe(false);
  });

  it('falls back to the last segment when the whole route is shared', () => {
    // `short` runs entirely along `long`, within a pixel of it.
    const edges = new Map([
      ['short', [{ x: 10, y: 0 }, { x: 10, y: 50 }, { x: 60, y: 50 }]],
      ['long', [{ x: 10.5, y: -10 }, { x: 10.5, y: 50.5 }, { x: 100, y: 50.5 }]],
    ]);

    const boxes = placeLabels(edges, new Map([['short', size]]));

    expect(centre(boxes.get('short'))).toEqual({ x: 35, y: 50 });
  });
});

describe('drawingBounds', () => {
  it('includes an edge route and its placed label that leave the nodes’ box', () => {
    // Two nodes stacked at x 70..170; the route from one to the other loops
    // out to x = 20 and back, and its label is placed on that loop.
    const placed: BoardLayout = {
      nodes: new Map([
        ['a', { x: 70, y: 0, width: 100, height: 40 }],
        ['b', { x: 70, y: 200, width: 100, height: 40 }],
      ]),
      edges: new Map([
        [
          'e',
          [
            { x: 120, y: 40 },
            { x: 120, y: 60 },
            { x: 20, y: 60 },
            { x: 20, y: 180 },
            { x: 120, y: 180 },
            { x: 120, y: 200 },
          ],
        ],
      ]),
      lanes: new Map(),
      groups: new Map(),
    };
    const labels = placeLabels(placed.edges, new Map([['e', { width: 60, height: 16 }]]));
    // The loop's vertical run, x = 20 from y 60 to 180, is the longest piece (the runs out and back are 100).
    expect(labels.get('e')).toEqual({ x: -10, y: 112, width: 60, height: 16 });

    const bounds = drawingBounds(placed, labels);

    // The label's left edge, 20 - 60 / 2, is the leftmost point drawn.
    expect(bounds).toEqual({ x: -10, y: 0, width: 180, height: 240 });
  });

  it('is the nodes’ box when every route stays inside it', () => {
    const placed: BoardLayout = {
      nodes: new Map([['a', { x: 10, y: 20, width: 30, height: 40 }]]),
      edges: new Map(),
      lanes: new Map(),
      groups: new Map(),
    };

    expect(drawingBounds(placed, new Map())).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('is null for an empty board', () => {
    const nothing = { nodes: new Map(), edges: new Map(), lanes: new Map(), groups: new Map() };

    expect(drawingBounds(nothing, new Map())).toBeNull();
  });
});

describe('the layout time limit', () => {
  const subject = board(['a', 'b'], ['a>b']);

  afterEach(() => {
    vi.useRealTimers();
    setLayoutEngineFactory(null);
  });

  it('gives up, stops the engine, and the next layout starts a new one', async () => {
    vi.useFakeTimers();
    const engines = stalledEngines();

    const run = layout(subject, sizes(subject), null, { timeLimit: true });
    const outcome = expect(run).rejects.toBeInstanceOf(LayoutTimeoutError);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS - 1);
    expect(engines.map((engine) => engine.terminated)).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1);
    await outcome;
    expect(engines.map((engine) => engine.terminated)).toEqual([true]);

    void layout(subject, sizes(subject), null, { timeLimit: true }).catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(engines.map((engine) => engine.terminated)).toEqual([true, false]);
  });

  it('waits however long it takes without a time limit', async () => {
    vi.useFakeTimers();
    const engines = stalledEngines();
    let settled = false;

    void layout(subject, sizes(subject), null).finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS * 10);

    expect(settled).toBe(false);
    expect(engines.map((engine) => engine.terminated)).toEqual([false]);
  });

  it('runs a layout waiting on an engine another layout stopped on the next one', async () => {
    vi.useFakeTimers();
    // The first engine never answers; the next answers with the graph as given.
    const made: string[] = [];
    setLayoutEngineFactory((): LayoutEngine => {
      made.push(made.length === 0 ? 'stalled' : 'answering');
      return {
        layout: (graph) =>
          made.length === 1 ? new Promise<never>(() => {}) : Promise.resolve(graph),
        terminate: () => {},
      };
    });

    const waiting = layout(subject, sizes(subject), null);
    const limited = layout(subject, sizes(subject), null, { timeLimit: true });
    const outcome = expect(limited).rejects.toBeInstanceOf(LayoutTimeoutError);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS);
    await outcome;

    await expect(waiting).resolves.toBeDefined();
    expect(made).toEqual(['stalled', 'answering']);
  });
});

describe('the layout boundary', () => {
  it('is the only module of the app that imports elkjs, besides ELK’s worker', () => {
    // Every source module of the app, as text (tests and what they share aside).
    const sources = import.meta.glob<string>(
      ['../../**/*.{ts,tsx}', '!../../**/*.{test,testkit}.{ts,tsx}'],
      { query: '?raw', import: 'default', eager: true },
    );
    const importers = Object.entries(sources)
      .filter(([, text]) =>
        /from\s+['"]elkjs|import\s*\(?\s*['"]elkjs/.test(text),
      )
      .map(([path]) => path);

    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(importers.sort()).toEqual(['./elkWorker.ts', './layout.ts']);
  });
});
