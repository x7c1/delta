import { describe, expect, it } from 'vitest';
import { backEdges, fewestBackEdges } from './backEdges';
import type { GraphEdge } from './graph';

/** Edges from `from>to`, each with that as its id. */
function edgesOf(...pairs: string[]): GraphEdge[] {
  return pairs.map((id) => {
    const [from, to] = id.split('>');
    return { id, from, to };
  });
}

/** `count` edges between `members`, from a fixed sequence that `seed` starts. */
function generated(members: readonly string[], count: number, seed: number): GraphEdge[] {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return members[Math.floor((state / 2147483648) * members.length)];
  };
  const edges: GraphEdge[] = [];
  while (edges.length < count) {
    const [from, to] = [next(), next()];
    if (from !== to) {
      edges.push({ id: `e${edges.length}`, from, to });
    }
  }
  return edges;
}

function names(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `m${index}`);
}

function hasCycle(edges: readonly GraphEdge[]): boolean {
  let left = edges;
  for (;;) {
    const sources = new Set(left.map(({ from }) => from));
    const kept = left.filter(({ to }) => sources.has(to));
    if (kept.length === left.length) {
      return left.length > 0;
    }
    left = kept;
  }
}

/** `edges` with those in `turned` the other way round. */
function turnedRound(edges: readonly GraphEdge[], turned: ReadonlySet<string>): GraphEdge[] {
  return edges.map((edge) =>
    turned.has(edge.id) ? { id: edge.id, from: edge.to, to: edge.from } : edge,
  );
}

function permutations(items: readonly string[]): string[][] {
  return items.length === 0
    ? [[]]
    : items.flatMap((item, index) =>
        permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
          item,
          ...rest,
        ]),
      );
}

describe('fewestBackEdges', () => {
  it('turns none where no edge closes a cycle, whatever the order given', () => {
    expect([...fewestBackEdges(['c', 'b', 'a'], edgesOf('a>b', 'b>c', 'a>c'))]).toEqual([]);
  });

  it('turns the fewest edges, and between orders with as few keeps to the one given', () => {
    // One edge breaks both cycles; either edge of a pair breaks one.
    expect([...fewestBackEdges(['a', 'b', 'c', 'd'], edgesOf('a>b', 'b>c', 'c>a', 'b>d', 'd>a'))]).toEqual(
      ['a>b'],
    );
    expect([...fewestBackEdges(['a', 'b'], edgesOf('a>b', 'b>a'))]).toEqual(['b>a']);
    expect([...fewestBackEdges(['b', 'a'], edgesOf('a>b', 'b>a'))]).toEqual(['a>b']);
  });

  it('finds what trying every order does', () => {
    const members = names(6);
    const orders = permutations(members);
    for (let seed = 1; seed <= 20; seed += 1) {
      const edges = generated(members, 12, seed);
      const back = (order: string[]) =>
        edges.filter(({ from, to }) => order.indexOf(from) > order.indexOf(to));
      const swaps = (order: string[]) =>
        members.flatMap((one, index) =>
          members.slice(index + 1).filter((other) => order.indexOf(one) > order.indexOf(other)),
        ).length;
      const fewest = Math.min(...orders.map((order) => back(order).length));
      const best = orders.filter((order) => back(order).length === fewest);
      const closest = Math.min(...best.map(swaps));

      const found = [...fewestBackEdges(members, edges)];

      const allowed = best
        .filter((order) => swaps(order) === closest)
        .map((order) => back(order).map(({ id }) => id));
      expect(allowed, `seed ${seed}`).toContainEqual(found);
    }
  });

  it('leaves no cycle with more members than it can order', () => {
    const members = names(40);
    const edges = generated(members, 120, 7);
    expect(hasCycle(edges)).toBe(true);

    const turned = fewestBackEdges(members, edges);

    expect(hasCycle(turnedRound(edges, turned))).toBe(false);
    expect(turned.size).toBeLessThan(edges.length / 2);
  });

  // Trying every order takes time that doubles with each member, so the number
  // of members past which it walks the edges instead is what keeps it to a few
  // milliseconds.
  it('tries every order of at most 14 members, and walks the edges for more', () => {
    // Walked from `m0`, both edges back from `m1` close the cycle; the best
    // order puts `m1` first and turns the one edge from `m0` alone.
    const edges: GraphEdge[] = [
      { id: 'there', from: 'm0', to: 'm1' },
      { id: 'back', from: 'm1', to: 'm0' },
      { id: 'back again', from: 'm1', to: 'm0' },
    ];

    expect([...fewestBackEdges(names(14), edges)]).toEqual(['there']);
    expect([...fewestBackEdges(names(15), edges)]).toEqual(['back', 'back again']);
  });
});

describe('backEdges', () => {
  it('turns an edge that leads back between two frames, though the nodes form no cycle', () => {
    const parents = new Map([
      ['alb', 'public'],
      ['nat', 'public'],
      ['app', 'private'],
      ['public', 'vpc'],
      ['private', 'vpc'],
    ]);
    const edges = edgesOf('user>alb', 'alb>app', 'app>nat');

    // The frame the reader meets first stays on top, wherever its nodes are listed.
    for (const nodes of [
      ['user', 'alb', 'nat', 'app'],
      ['app', 'nat', 'alb', 'user'],
    ]) {
      expect([...backEdges(nodes, edges, (id) => id, parents)]).toEqual(['app>nat']);
    }
  });

  it('starts from the nodes nothing points at, then from the first left over', () => {
    const order = ['b', 'a', 'd', 'c'];
    const same = (id: string) => id;

    expect([...backEdges(order, edgesOf('c>d', 'd>b', 'b>a', 'a>b'), same, new Map())]).toEqual([
      'a>b',
    ]);
    expect([...backEdges(order, edgesOf('a>b', 'b>a'), same, new Map())]).toEqual(['a>b']);
  });

  it('counts an edge as one between what stands for its ends', () => {
    // `x` and `y` stand in one grid: the edges between them are the grid's own.
    const memberOf = (id: string) => (id === 'x' || id === 'y' ? 'grid' : id);

    const turned = backEdges(
      ['x', 'y', 'a'],
      edgesOf('x>y', 'y>x', 'a>x', 'y>a'),
      memberOf,
      new Map([['grid', 'frame']]),
    );

    // The reader starts in the grid, so the edge back into it is turned.
    expect([...turned]).toEqual(['a>x']);
  });

  it('leaves no cycle at any level of a deep board, past what it can order too', () => {
    // 60 nodes, 20 in no frame and the rest in frames one inside another.
    const nodes = names(60);
    const parents = new Map(
      nodes.slice(20).map((node, index) => [node, `f${Math.floor(index / 5)}`]),
    );
    for (let frame = 1; frame < 8; frame += 1) {
      parents.set(`f${frame}`, `f${Math.floor((frame - 1) / 2)}`);
    }
    const edges = generated(nodes, 150, 11);
    const pathOf = (node: string) => {
      const path = [node];
      for (let at = parents.get(node); at !== undefined; at = parents.get(at)) {
        path.unshift(at);
      }
      return path;
    };

    const turned = backEdges(nodes, edges, (id) => id, parents);

    const levels = new Map<string, GraphEdge[]>();
    for (const { id, from, to } of turnedRound(edges, turned)) {
      const [one, other] = [pathOf(from), pathOf(to)];
      const depth = one.findIndex((member, index) => member !== other[index]);
      const level = one[depth - 1] ?? '';
      levels.set(level, [
        ...(levels.get(level) ?? []),
        { id, from: one[depth], to: other[depth] },
      ]);
    }
    expect(levels.size).toBeGreaterThan(3);
    for (const [level, joined] of levels) {
      expect(hasCycle(joined), level).toBe(false);
    }
  });
});
