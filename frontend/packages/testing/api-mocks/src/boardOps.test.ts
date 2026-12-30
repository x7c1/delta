import { describe, expect, it } from 'vitest';
import type { Board, BoardOp } from '@delta/wire-gen';
import { MockBoardOpsRefused, applyMockBoardOps } from './boardOps';

/** `subnet` in `vpc`; lane `shop` in `subnet`, `web` in `vpc`; node `api` in `subnet`. */
const BOARD: Board = {
  id: 'b-1',
  title: 'Network',
  groups: [
    { id: 'subnet', label: 'Subnet', group: 'vpc' },
    { id: 'vpc', label: 'VPC', group: null },
  ],
  lanes: [
    { id: 'shop', label: 'Shop', group: 'subnet' },
    { id: 'web', label: 'Web', group: 'vpc' },
  ],
  nodes: [
    { id: 'api', label: 'API', note: null, lane: null, group: 'subnet' },
    { id: 'pick', label: 'Pick', note: null, lane: 'shop', group: null },
  ],
  edges: [],
};

const apply = (ops: BoardOp[]) => applyMockBoardOps(BOARD, ops, (prefix) => `${prefix}-1`);

function refusal(op: BoardOp): string {
  try {
    apply([op]);
  } catch (error) {
    if (error instanceof MockBoardOpsRefused) {
      return error.kind;
    }
    throw error;
  }
  return 'accepted';
}

describe('applyMockBoardOps on groups', () => {
  it('moves what was in a removed group one level out, as the server does', () => {
    const { board, applied } = apply([{ op: 'remove-group', id: 'subnet' }]);
    expect(applied).toEqual([
      {
        kind: 'group-removed',
        id: 'subnet',
        nodes: ['api'],
        lanes: ['shop'],
        groups: [],
        group: 'vpc',
      },
    ]);
    expect(board.lanes.map((lane) => [lane.id, lane.group])).toEqual([
      ['web', 'vpc'],
      ['shop', 'vpc'],
    ]);
    expect(board.nodes[0].group).toBe('vpc');
  });

  it('adds a group before the sibling named, or after the groups', () => {
    const { board } = apply([
      { op: 'add-group', id: 'edge', label: 'Edge', before: 'vpc' },
      { op: 'add-group', id: 'tail', label: 'Tail' },
    ]);
    expect(board.groups.map((group) => group.id)).toEqual(['subnet', 'edge', 'vpc', 'tail']);
  });

  it('leaves the nodes of a removed lane in its group', () => {
    const { board, applied } = apply([{ op: 'remove-lane', id: 'shop' }]);
    expect(applied).toEqual([
      { kind: 'lane-removed', id: 'shop', nodes: ['pick'], group: 'subnet' },
    ]);
    expect(board.nodes[1]).toMatchObject({ lane: null, group: 'subnet' });
  });

  it.each<[string, BoardOp]>([
    ['duplicate_group', { op: 'add-group', id: 'vpc', label: 'Again' }],
    ['unknown_group', { op: 'add-node', label: 'A', group: 'ghost' }],
    ['group_cycle', { op: 'set-group', id: 'vpc', group: 'subnet' }],
    ['group_cycle', { op: 'set-group', id: 'vpc', group: 'vpc' }],
    ['two_containers', { op: 'set-node', id: 'api', lane: 'web', group: 'vpc' }],
    ['lane_not_sibling', { op: 'set-lane', id: 'shop', before: 'web' }],
    ['unknown_group', { op: 'add-group', label: 'A', before: 'ghost' }],
    ['group_not_sibling', { op: 'add-group', label: 'A', before: 'subnet' }],
    ['accepted', { op: 'set-lane', id: 'shop', group: 'vpc', before: 'web' }],
    ['accepted', { op: 'set-node', id: 'api', lane: 'web', group: null }],
  ])('answers %s', (kind, op) => {
    expect(refusal(op)).toBe(kind);
  });
});
