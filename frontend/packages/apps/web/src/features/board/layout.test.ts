import { describe, expect, it } from 'vitest';
import type { Board, BoardEdge } from '@delta/wire-gen';
import {
  LAYOUT_ENGINE,
  drawingBounds,
  keptLayout,
  layout,
  midpoint,
  previousFromKept,
  type BoardLayout,
  type Size,
} from './layout';

/** A board from node ids and `from>to` edges, each node labelled by its id. */
function board(ids: string[], edges: string[]): Board {
  return {
    id: 'b-test',
    title: 'Test',
    nodes: ids.map((id) => ({ id, label: id, note: null })),
    edges: edges.map((pair, index): BoardEdge => {
      const [from, to] = pair.split('>');
      return { id: `e-${index}`, from, to, label: null };
    }),
  };
}

function sizes(subject: Board): Map<string, Size> {
  return new Map(
    subject.nodes.map((node, index) => [
      node.id,
      // Varied widths, so placement is not trivially symmetric.
      { width: 80 + (index % 3) * 30, height: 36 },
    ]),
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
      expect(rect).toMatchObject(measured.get(node.id) ?? {});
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

  it('keeps the picture when one node is added to a board of ten', async () => {
    const first = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    const grown = board(
      CHAIN_AND_BRANCH.nodes.map((node) => node.id).concat('k'),
      CHAIN_AND_BRANCH.edges.map((edge) => `${edge.from}>${edge.to}`).concat('f>k'),
    );

    const second = await layout(grown, sizes(grown), first);

    expect(second.nodes.get('k')).toBeDefined();
    expect(moved(first, second, 8).length).toBeLessThanOrEqual(3);
  });

  it('lays the same board out the same way every time', async () => {
    const one = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);
    const two = await layout(CHAIN_AND_BRANCH, sizes(CHAIN_AND_BRANCH), null);

    expect([...two.nodes]).toEqual([...one.nodes]);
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

describe('drawingBounds', () => {
  it('includes an edge route and its label that leave the nodes’ box', () => {
    // Two nodes stacked at x 100..200; the route from one to the other loops
    // out to x = 20 and back, and its label sits on that loop.
    const placed: BoardLayout = {
      nodes: new Map([
        ['a', { x: 100, y: 0, width: 100, height: 40 }],
        ['b', { x: 100, y: 200, width: 100, height: 40 }],
      ]),
      edges: new Map([
        [
          'e',
          [
            { x: 150, y: 40 },
            { x: 150, y: 60 },
            { x: 20, y: 60 },
            { x: 20, y: 180 },
            { x: 150, y: 180 },
            { x: 150, y: 200 },
          ],
        ],
      ]),
    };
    // The route is 420 long; its middle, (20, 120), is where the label goes.
    expect(midpoint(placed.edges.get('e') ?? [])).toEqual({ x: 20, y: 120 });

    const bounds = drawingBounds(placed, new Map([['e', { width: 60, height: 16 }]]));

    // The label's left edge, 20 - 60 / 2, is the leftmost point drawn.
    expect(bounds).toEqual({ x: -10, y: 0, width: 210, height: 240 });
  });

  it('is the nodes’ box when every route stays inside it', () => {
    const placed: BoardLayout = {
      nodes: new Map([['a', { x: 10, y: 20, width: 30, height: 40 }]]),
      edges: new Map(),
    };

    expect(drawingBounds(placed, new Map())).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  it('is null for an empty board', () => {
    expect(drawingBounds({ nodes: new Map(), edges: new Map() }, new Map())).toBeNull();
  });
});

describe('the layout boundary', () => {
  it('is the only module of the app that imports elkjs', () => {
    // Every source module of the app, as text (tests aside).
    const sources = import.meta.glob<string>(
      ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}'],
      { query: '?raw', import: 'default', eager: true },
    );
    const importers = Object.entries(sources)
      .filter(([, text]) => /from\s+['"]elkjs|import\(\s*['"]elkjs/.test(text))
      .map(([path]) => path);

    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(importers).toEqual(['./layout.ts']);
  });
});
