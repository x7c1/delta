import { describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { boardChanges, boardRemovals } from './changes';

const BEFORE: Board = {
  id: 'b-1',
  title: 'Flow',
  nodes: [
    { id: 'a', label: 'A', note: null },
    { id: 'b', label: 'B', note: 'about B' },
    { id: 'c', label: 'C', note: null },
  ],
  edges: [
    { id: 'ab', from: 'a', to: 'b', label: null },
    { id: 'bc', from: 'b', to: 'c', label: 'then' },
  ],
};

/** The ids `boardChanges` reports, sorted, for readable comparisons. */
function changed(previous: Board, next: Board) {
  const { nodes, edges } = boardChanges(previous, next);
  return { nodes: [...nodes].sort(), edges: [...edges].sort() };
}

describe('boardChanges', () => {
  it('marks nothing for an unchanged board, even a copy of it', () => {
    expect(changed(BEFORE, structuredClone(BEFORE))).toEqual({
      nodes: [],
      edges: [],
    });
  });

  it('finds added nodes and edges by id', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [...BEFORE.nodes, { id: 'd', label: 'D', note: null }],
      edges: [...BEFORE.edges, { id: 'cd', from: 'c', to: 'd', label: null }],
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: ['d'], edges: ['cd'] });
  });

  it('finds nodes whose label or note changed', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [
        { id: 'a', label: 'Renamed', note: null },
        { id: 'b', label: 'B', note: null },
        { id: 'c', label: 'C', note: null },
      ],
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: ['a', 'b'], edges: [] });
  });

  it('finds edges whose label, source or target changed', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [...BEFORE.nodes, { id: 'd', label: 'D', note: null }],
      edges: [
        { id: 'ab', from: 'a', to: 'b', label: 'first' },
        { id: 'bc', from: 'b', to: 'd', label: 'then' },
      ],
    };
    const reversed: Board = {
      ...BEFORE,
      edges: [BEFORE.edges[0], { id: 'bc', from: 'c', to: 'b', label: 'then' }],
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: ['d'], edges: ['ab', 'bc'] });
    expect(changed(BEFORE, reversed)).toEqual({ nodes: [], edges: ['bc'] });
  });

  it('does not report a removed node or edge', () => {
    const next: Board = {
      ...BEFORE,
      nodes: BEFORE.nodes.slice(0, 2),
      edges: BEFORE.edges.slice(0, 1),
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: [], edges: [] });
  });
});

describe('boardRemovals', () => {
  /** The ids `boardRemovals` reports, sorted. */
  function removed(previous: Board, next: Board) {
    const { nodes, edges } = boardRemovals(previous, next);
    return { nodes: [...nodes].sort(), edges: [...edges].sort() };
  }

  it('reports nothing for an unchanged board or one that only grew', () => {
    const grown: Board = {
      ...BEFORE,
      nodes: [...BEFORE.nodes, { id: 'd', label: 'D', note: null }],
      edges: [...BEFORE.edges, { id: 'cd', from: 'c', to: 'd', label: null }],
    };

    expect(removed(BEFORE, structuredClone(BEFORE))).toEqual({ nodes: [], edges: [] });
    expect(removed(BEFORE, grown)).toEqual({ nodes: [], edges: [] });
  });

  it('finds removed nodes and edges by id, not renamed ones', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [
        { id: 'a', label: 'Renamed', note: null },
        ...BEFORE.nodes.slice(1),
      ],
      edges: BEFORE.edges.slice(1),
    };

    expect(removed(BEFORE, next)).toEqual({ nodes: [], edges: ['ab'] });
  });

  it('reports the edges of a removed node as removed', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [BEFORE.nodes[0], BEFORE.nodes[2]],
      edges: [],
    };

    expect(removed(BEFORE, next)).toEqual({ nodes: ['b'], edges: ['ab', 'bc'] });
  });

  it('reports the old route of an edge whose node went, even if its id stays', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [BEFORE.nodes[0], BEFORE.nodes[2]],
      edges: [{ id: 'ab', from: 'a', to: 'c', label: null }],
    };

    expect(removed(BEFORE, next)).toEqual({ nodes: ['b'], edges: ['ab', 'bc'] });
  });
});
