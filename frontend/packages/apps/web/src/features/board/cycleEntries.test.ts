import { describe, expect, it } from 'vitest';
import { cycleEntries } from './cycleEntries';

/** Edges from `from>to` pairs. */
function edges(...pairs: string[]): { from: string; to: string }[] {
  return pairs.map((pair) => {
    const [from, to] = pair.split('>');
    return { from, to };
  });
}

describe('cycleEntries', () => {
  it('is empty for a graph without cycles', () => {
    expect(cycleEntries(['a', 'b', 'c'], edges('a>b', 'b>c', 'a>c'))).toEqual(new Set());
  });

  it('is the first node of a cycle in the given order', () => {
    const nodes = ['internet', 'alb', 'app', 'nat', 'db'];
    const found = cycleEntries(
      nodes,
      edges('internet>alb', 'alb>app', 'app>nat', 'nat>internet', 'app>db'),
    );

    expect(found).toEqual(new Set(['internet']));
  });

  it('follows the given order, not the edges', () => {
    expect(cycleEntries(['b', 'a'], edges('a>b', 'b>a'))).toEqual(new Set(['b']));
  });

  it('has nothing for a cycle another node leads into', () => {
    expect(cycleEntries(['a', 'b', 'c'], edges('c>a', 'a>b', 'b>a'))).toEqual(new Set());
  });

  it('has one entry for each cycle nothing leads into', () => {
    const found = cycleEntries(
      ['a', 'b', 'c', 'd', 'e'],
      edges('a>b', 'b>a', 'c>d', 'd>e', 'e>c', 'b>c'),
    );

    // `b > c` leads into the second cycle, so it has none.
    expect(found).toEqual(new Set(['a']));
  });

  it('ignores an edge from a node to itself', () => {
    expect(cycleEntries(['a', 'b'], edges('a>a', 'a>b'))).toEqual(new Set());
  });
});
