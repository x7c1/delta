import { describe, expect, it } from 'vitest';
import type { Board } from '@delta/wire-gen';
import { boardChanges } from './changes';

const BEFORE: Board = {
  id: 'b-1',
  title: 'Flow',
  groups: [],
  lanes: [],
  nodes: [
    { id: 'a', label: 'A', note: null, lane: null, group: null },
    { id: 'b', label: 'B', note: 'about B', lane: null, group: null },
    { id: 'c', label: 'C', note: null, lane: null, group: null },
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
      nodes: [...BEFORE.nodes, { id: 'd', label: 'D', note: null, lane: null, group: null }],
      edges: [...BEFORE.edges, { id: 'cd', from: 'c', to: 'd', label: null }],
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: ['d'], edges: ['cd'] });
  });

  it('finds nodes whose label or note changed', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [
        { id: 'a', label: 'Renamed', note: null, lane: null, group: null },
        { id: 'b', label: 'B', note: null, lane: null, group: null },
        { id: 'c', label: 'C', note: null, lane: null, group: null },
      ],
    };

    expect(changed(BEFORE, next)).toEqual({ nodes: ['a', 'b'], edges: [] });
  });

  it('finds nodes whose lane changed, not those of a renamed lane', () => {
    const lanes = [
      { id: 'shop', label: 'Shop', group: null },
      { id: 'depot', label: 'Depot', group: null },
    ];
    const inLanes = (a: string | null, b: string | null, c: string | null): Board => ({
      ...BEFORE,
      lanes,
      nodes: BEFORE.nodes.map((node, index) => ({ ...node, lane: [a, b, c][index] })),
    });
    const before = inLanes('shop', 'shop', null);

    expect(changed(before, inLanes('shop', 'depot', 'shop')).nodes).toEqual(['b', 'c']);
    expect(changed(before, inLanes(null, 'shop', null)).nodes).toEqual(['a']);
    expect(changed(before, { ...before, lanes: [{ ...lanes[0], label: 'Store' }, lanes[1]] })).toEqual({
      nodes: [],
      edges: [],
    });
  });

  it('finds nodes whose group changed, not those of a lane or a group that moved', () => {
    const before: Board = {
      ...BEFORE,
      groups: [
        { id: 'vpc', label: 'VPC', group: null },
        { id: 'subnet', label: 'Subnet', group: null },
      ],
      lanes: [{ id: 'shop', label: 'Shop', group: null }],
      nodes: [
        { ...BEFORE.nodes[0], group: 'vpc' },
        { ...BEFORE.nodes[1], group: 'subnet' },
        { ...BEFORE.nodes[2], lane: 'shop' },
      ],
    };
    const moved = (group: string | null): Board => ({
      ...before,
      nodes: [{ ...before.nodes[0], group }, ...before.nodes.slice(1)],
    });

    expect(changed(before, moved('subnet')).nodes).toEqual(['a']);
    expect(changed(before, moved(null)).nodes).toEqual(['a']);
    expect(
      changed(before, {
        ...before,
        groups: [before.groups[0], { ...before.groups[1], label: 'Private', group: 'vpc' }],
        lanes: [{ ...before.lanes[0], group: 'vpc' }],
      }),
    ).toEqual({ nodes: [], edges: [] });
  });

  it('finds edges whose label, source or target changed', () => {
    const next: Board = {
      ...BEFORE,
      nodes: [...BEFORE.nodes, { id: 'd', label: 'D', note: null, lane: null, group: null }],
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
