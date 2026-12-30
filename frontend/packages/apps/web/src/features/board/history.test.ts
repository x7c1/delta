import { describe, expect, it } from 'vitest';
import { applyMockBoardOps, type MintMockBoardId } from '@delta/api-mocks';
import type { Board, BoardOp } from '@delta/wire-gen';
import {
  KEPT_EDITS,
  historyEntry,
  recordEdit,
  type BoardHistory,
  type HistoryEntry,
} from './history';

/**
 * a ("about a") → b ("leads to"), b → c, c → a: three nodes, three edges, so
 * removing `b` takes two edges with it. `a` and `b` are in the middle one of
 * three lanes, `c` in none.
 */
const BEFORE: Board = {
  id: 'b-1',
  title: 'Flow',
  groups: [],
  lanes: [
    { id: 'shop', label: 'Shop', group: null },
    { id: 'depot', label: 'Depot', group: null },
    { id: 'road', label: 'Road', group: null },
  ],
  nodes: [
    { id: 'a', label: 'A', note: 'about a', lane: 'depot', group: null },
    { id: 'b', label: 'B', note: 'about b', lane: 'depot', group: null },
    { id: 'c', label: 'C', note: null, lane: null, group: null },
  ],
  edges: [
    { id: 'e-ab', from: 'a', to: 'b', label: 'leads to' },
    { id: 'e-bc', from: 'b', to: 'c', label: null },
    { id: 'e-ca', from: 'c', to: 'a', label: 'back' },
  ],
};

/**
 * `rack` in `subnet` in `vpc`. In `subnet`, the lanes `shop` (holding `pick`)
 * and `depot` beside the node `api`; in `vpc`, the lanes `web` and `road`
 * beside the node `db`; in no group, the lane `yard` (holding `ship`) and the
 * node `idea`. Lanes of different groups are mixed up in the list.
 */
const GROUPED: Board = {
  id: 'b-2',
  title: 'Network',
  groups: [
    { id: 'rack', label: 'Rack', group: 'subnet' },
    { id: 'subnet', label: 'Subnet', group: 'vpc' },
    { id: 'vpc', label: 'VPC', group: null },
  ],
  lanes: [
    { id: 'shop', label: 'Shop', group: 'subnet' },
    { id: 'web', label: 'Web', group: 'vpc' },
    { id: 'depot', label: 'Depot', group: 'subnet' },
    { id: 'yard', label: 'Yard', group: null },
    { id: 'road', label: 'Road', group: 'vpc' },
  ],
  nodes: [
    { id: 'api', label: 'API', note: null, lane: null, group: 'subnet' },
    { id: 'db', label: 'DB', note: 'rows', lane: null, group: 'vpc' },
    { id: 'pick', label: 'Pick', note: null, lane: 'shop', group: null },
    { id: 'ship', label: 'Ship', note: null, lane: 'yard', group: null },
    { id: 'idea', label: 'Idea', note: null, lane: null, group: null },
  ],
  edges: [{ id: 'e-1', from: 'api', to: 'db', label: null }],
};

/** A minting function as the server's: `n-1`, `e-2`, … */
function minter(): MintMockBoardId {
  let minted = 0;
  return (prefix) => {
    minted += 1;
    return `${prefix}-${minted}`;
  };
}

/**
 * The board as a reader sees it: its groups by id, the lanes of each group in
 * order, its nodes by id, and its edges by their ends and labels.
 */
function shape(board: Board) {
  const siblings: Record<string, Board['lanes']> = {};
  for (const lane of board.lanes) {
    (siblings[lane.group ?? ''] ??= []).push(lane);
  }
  const siblingGroups: Record<string, Board['groups']> = {};
  for (const group of board.groups) {
    (siblingGroups[group.group ?? ''] ??= []).push(group);
  }
  return {
    groups: siblingGroups,
    lanes: siblings,
    nodes: [...board.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: board.edges.map(({ from, to, label }) => `${from}->${to}:${label ?? ''}`).sort(),
  };
}

/**
 * Apply `ops` to `before` as the server would, record the entry, and apply
 * its reverse batch to the board after the edit.
 */
function editAndUndo(ops: BoardOp[], before = BEFORE) {
  const mint = minter();
  const edited = applyMockBoardOps(before, ops, mint);
  const entry = historyEntry(before, ops, edited.applied);
  const undone = applyMockBoardOps(edited.board, entry.reverse, mint);
  return { edited, entry, undone, mint };
}

describe('historyEntry', () => {
  const edits: [string, BoardOp[]][] = [
    ['adds a node', [{ op: 'add-node', id: 'n-new', label: 'New' }]],
    [
      'adds a node after another',
      [
        { op: 'add-node', id: 'n-new', label: 'New' },
        { op: 'add-edge', from: 'a', to: 'n-new' },
      ],
    ],
    ['adds an edge', [{ op: 'add-edge', from: 'a', to: 'c' }]],
    ['renames a node', [{ op: 'set-node', id: 'a', label: 'Renamed' }]],
    ['sets a note', [{ op: 'set-node', id: 'c', note: 'about c' }]],
    ['clears a note', [{ op: 'set-node', id: 'a', note: null }]],
    ['sets an edge label', [{ op: 'set-edge', id: 'e-bc', label: 'then' }]],
    ['clears an edge label', [{ op: 'set-edge', id: 'e-ab', label: null }]],
    ['moves an edge end', [{ op: 'set-edge', id: 'e-ab', to: 'c' }]],
    ['moves both edge ends and the label', [{ op: 'set-edge', id: 'e-ab', from: 'b', to: 'c', label: 'x' }]],
    ['removes an edge', [{ op: 'remove-edge', id: 'e-ab' }]],
    ['removes a node with its edges and note', [{ op: 'remove-node', id: 'b' }]],
    ['adds a lane at the right end', [{ op: 'add-lane', label: 'Bank' }]],
    ['adds a lane before another', [{ op: 'add-lane', label: 'Bank', before: 'depot' }]],
    [
      'adds a lane and a node in it',
      [
        { op: 'add-lane', id: 'bank', label: 'Bank' },
        { op: 'add-node', id: 'pay', label: 'Pay', lane: 'bank' },
      ],
    ],
    ['renames a lane', [{ op: 'set-lane', id: 'depot', label: 'Warehouse' }]],
    ['moves a lane leftwards', [{ op: 'set-lane', id: 'road', before: 'shop' }]],
    ['moves a lane rightwards', [{ op: 'set-lane', id: 'shop', before: 'road' }]],
    ['moves a lane to the right end', [{ op: 'set-lane', id: 'shop', before: null }]],
    ['renames and moves a lane', [{ op: 'set-lane', id: 'depot', label: 'D', before: 'shop' }]],
    ['removes a lane with nodes in it', [{ op: 'remove-lane', id: 'depot' }]],
    ['removes the rightmost lane', [{ op: 'remove-lane', id: 'road' }]],
    ['puts a node in a lane', [{ op: 'set-node', id: 'c', lane: 'road' }]],
    ['moves a node to another lane', [{ op: 'set-node', id: 'a', label: 'X', lane: 'shop' }]],
    ['takes a node out of its lane', [{ op: 'set-node', id: 'a', lane: null }]],
    [
      'removes neighbouring lanes, left first',
      [
        { op: 'remove-lane', id: 'shop' },
        { op: 'remove-lane', id: 'depot' },
      ],
    ],
    [
      'removes neighbouring lanes, right first',
      [
        { op: 'remove-lane', id: 'depot' },
        { op: 'remove-lane', id: 'shop' },
      ],
    ],
    [
      'removes a lane, then a node that was in it',
      [
        { op: 'remove-lane', id: 'depot' },
        { op: 'remove-node', id: 'b' },
      ],
    ],
  ];

  it.each(edits)('reverses an edit that %s, ids included', (_, ops) => {
    const { edited, undone } = editAndUndo(ops);
    expect(shape(edited.board)).not.toEqual(shape(BEFORE));
    expect(shape(undone.board)).toEqual(shape(BEFORE));
    expect(undone.board.edges.map((edge) => edge.id).sort()).toEqual(['e-ab', 'e-bc', 'e-ca']);
  });

  it.each(edits)('redoes an edit that %s after its undo, ids included', (_, ops) => {
    const { edited, entry, undone, mint } = editAndUndo(ops);
    const redone = applyMockBoardOps(undone.board, entry.forward, mint);
    expect(redone.board).toEqual(edited.board);
  });

  const groupEdits: [string, BoardOp[]][] = [
    ['adds a group', [{ op: 'add-group', label: 'Region' }]],
    [
      'adds a group in another and puts a lane, a node and a group in it',
      [
        { op: 'add-group', id: 'zone', label: 'Zone', group: 'vpc' },
        { op: 'set-lane', id: 'web', group: 'zone' },
        { op: 'set-node', id: 'pick', group: 'zone' },
        { op: 'set-group', id: 'subnet', group: 'zone' },
        { op: 'add-lane', id: 'bank', label: 'Bank', group: 'zone', before: 'web' },
        { op: 'add-node', id: 'pay', label: 'Pay', group: 'zone' },
      ],
    ],
    ['renames a group', [{ op: 'set-group', id: 'subnet', label: 'Private' }]],
    ['moves a group to another', [{ op: 'set-group', id: 'rack', label: 'R', group: 'vpc' }]],
    ['takes a group out to the top', [{ op: 'set-group', id: 'subnet', group: null }]],
    ['removes an empty group', [{ op: 'remove-group', id: 'rack' }]],
    ['removes a group with nodes, lanes and a group in it', [{ op: 'remove-group', id: 'subnet' }]],
    ['removes a group at the top', [{ op: 'remove-group', id: 'vpc' }]],
    [
      'removes a group and the one around it, the inner first',
      [
        { op: 'remove-group', id: 'subnet' },
        { op: 'remove-group', id: 'vpc' },
      ],
    ],
    [
      'removes a group and the one around it, the outer first',
      [
        { op: 'remove-group', id: 'vpc' },
        { op: 'remove-group', id: 'subnet' },
      ],
    ],
    [
      'removes a group, then what it left',
      [
        { op: 'remove-group', id: 'subnet' },
        { op: 'remove-node', id: 'api' },
        { op: 'remove-lane', id: 'shop' },
        { op: 'set-lane', id: 'depot', before: 'web' },
      ],
    ],
    ['adds a lane in a group', [{ op: 'add-lane', label: 'Bank', group: 'subnet', before: 'depot' }]],
    ['puts a lane in a group', [{ op: 'set-lane', id: 'yard', group: 'subnet' }]],
    [
      'moves a lane to a place in another group',
      [{ op: 'set-lane', id: 'shop', label: 'S', group: 'vpc', before: 'road' }],
    ],
    ['takes a lane out of its group', [{ op: 'set-lane', id: 'web', group: null }]],
    ['moves a lane leftwards in its group', [{ op: 'set-lane', id: 'depot', before: 'shop' }]],
    ['moves a lane to the right end of its group', [{ op: 'set-lane', id: 'web', before: null }]],
    ['removes a lane in a group with a node in it', [{ op: 'remove-lane', id: 'shop' }]],
    [
      'removes a lane, then its group',
      [
        { op: 'remove-lane', id: 'shop' },
        { op: 'remove-group', id: 'subnet' },
      ],
    ],
    ['moves a node from a lane to a group', [{ op: 'set-node', id: 'pick', group: 'vpc' }]],
    ['moves a node from a group to a lane', [{ op: 'set-node', id: 'api', lane: 'web' }]],
    ['moves a node to another group', [{ op: 'set-node', id: 'api', label: 'A', group: 'vpc' }]],
    ['takes a node out of its group', [{ op: 'set-node', id: 'api', group: null }]],
    ['takes a node out of a lane in a group', [{ op: 'set-node', id: 'pick', lane: null }]],
    ['moves a node from no container to a group', [{ op: 'set-node', id: 'idea', group: 'rack' }]],
    ['moves a node from no container to a lane', [{ op: 'set-node', id: 'idea', lane: 'shop' }]],
    ['removes a node in a group', [{ op: 'remove-node', id: 'db' }]],
    [
      'moves a node to a group, then removes it',
      [
        { op: 'set-node', id: 'pick', group: 'rack' },
        { op: 'remove-node', id: 'pick' },
      ],
    ],
  ];

  it.each(groupEdits)('undoes and redoes an edit that %s', (_, ops) => {
    const { edited, entry, undone, mint } = editAndUndo(ops, GROUPED);
    expect(shape(edited.board)).not.toEqual(shape(GROUPED));
    expect(shape(undone.board)).toEqual(shape(GROUPED));
    const redone = applyMockBoardOps(undone.board, entry.forward, mint);
    expect(shape(redone.board)).toEqual(shape(edited.board));
    // And once more: the redone edit is undone by the same entry.
    const undoneAgain = applyMockBoardOps(redone.board, entry.reverse, mint);
    expect(shape(undoneAgain.board)).toEqual(shape(GROUPED));
  });

  it('brings a removed group back to its place among its siblings', () => {
    // `hall` and `lab` beside `vpc` at the top, `cage` beside `subnet` in
    // `vpc`; the lists mix the levels so a group's siblings are not adjacent.
    const board: Board = {
      ...GROUPED,
      groups: [
        { id: 'hall', label: 'Hall', group: null },
        { id: 'rack', label: 'Rack', group: 'subnet' },
        { id: 'subnet', label: 'Subnet', group: 'vpc' },
        { id: 'vpc', label: 'VPC', group: null },
        { id: 'cage', label: 'Cage', group: 'vpc' },
        { id: 'lab', label: 'Lab', group: null },
      ],
    };
    for (const id of ['hall', 'subnet', 'vpc', 'lab']) {
      const { entry, undone, mint } = editAndUndo([{ op: 'remove-group', id }], board);
      expect(shape(undone.board)).toEqual(shape(board));
      const redone = applyMockBoardOps(undone.board, entry.forward, mint);
      const undoneAgain = applyMockBoardOps(redone.board, entry.reverse, mint);
      expect(shape(undoneAgain.board)).toEqual(shape(board));
    }
    const { entry } = editAndUndo([{ op: 'remove-group', id: 'hall' }], board);
    expect(entry.reverse).toEqual([{ op: 'add-group', id: 'hall', label: 'Hall', before: 'vpc' }]);
  });

  it('follows a group added before a sibling through the batch', () => {
    const { entry, undone } = editAndUndo(
      [
        { op: 'add-group', id: 'gate', label: 'Gate', before: 'vpc' },
        { op: 'remove-group', id: 'gate' },
      ],
      GROUPED,
    );
    expect(entry.reverse).toEqual([
      { op: 'add-group', id: 'gate', label: 'Gate', before: 'vpc' },
      { op: 'remove-group', id: 'gate' },
    ]);
    expect(shape(undone.board)).toEqual(shape(GROUPED));
  });

  it('brings a removed group back with what was directly in it', () => {
    const { entry } = editAndUndo([{ op: 'remove-group', id: 'subnet' }], GROUPED);
    expect(entry.reverse).toEqual([
      { op: 'add-group', id: 'subnet', label: 'Subnet', group: 'vpc' },
      { op: 'set-node', id: 'api', group: 'subnet' },
      { op: 'set-lane', id: 'shop', group: 'subnet' },
      { op: 'set-lane', id: 'depot', group: 'subnet' },
      { op: 'set-group', id: 'rack', group: 'subnet' },
    ]);
  });

  it('changes nothing when a null names the container the node is not in', () => {
    const { edited, undone } = editAndUndo(
      [
        { op: 'set-node', id: 'api', lane: null },
        { op: 'set-node', id: 'pick', group: null },
      ],
      GROUPED,
    );
    expect(edited.board).toEqual(GROUPED);
    expect(undone.board).toEqual(GROUPED);
  });

  it('keeps every entry valid across undo and redo, the edge keeping its id', () => {
    // Remove e-ab, then relabel it back in: each step finds the edge by the
    // id it had, as the agent, which read it before, does too.
    const mint = minter();
    const removal: BoardOp[] = [{ op: 'remove-edge', id: 'e-ab' }];
    const removed = applyMockBoardOps(BEFORE, removal, mint);
    const entry = historyEntry(BEFORE, removal, removed.applied);
    const undone = applyMockBoardOps(removed.board, entry.reverse, mint);
    expect(undone.applied).toEqual([{ kind: 'edge-added', id: 'e-ab' }]);
    const relabelled = applyMockBoardOps(
      undone.board,
      [{ op: 'set-edge', id: 'e-ab', label: 'then' }],
      mint,
    );
    const redone = applyMockBoardOps(relabelled.board, entry.forward, mint);
    expect(redone.board.edges.some((edge) => edge.id === 'e-ab')).toBe(false);
  });

  it('gives the forward batch the ids the answer gave', () => {
    const ops: BoardOp[] = [{ op: 'add-node', label: 'New' }];
    const { entry } = editAndUndo(ops);
    expect(entry.forward).toEqual([{ op: 'add-node', id: 'n-1', label: 'New' }]);
    expect(entry.reverse).toEqual([{ op: 'remove-node', id: 'n-1' }]);

    const added = editAndUndo([{ op: 'add-edge', from: 'a', to: 'c' }]).entry;
    expect(added.forward).toEqual([{ op: 'add-edge', id: 'e-1', from: 'a', to: 'c' }]);
    expect(added.reverse).toEqual([{ op: 'remove-edge', id: 'e-1' }]);
  });

  it('brings a removed edge back under its old id', () => {
    const { entry, undone } = editAndUndo([{ op: 'remove-edge', id: 'e-ab' }]);
    expect(entry.reverse).toEqual([
      { op: 'add-edge', id: 'e-ab', from: 'a', to: 'b', label: 'leads to' },
    ]);
    expect(undone.board.edges).toContainEqual(BEFORE.edges[0]);
  });

  it('brings a removed node back with its edges under their old ids', () => {
    const { entry, undone } = editAndUndo([{ op: 'remove-node', id: 'b' }]);
    expect(entry.reverse).toEqual([
      { op: 'add-node', id: 'b', label: 'B', note: 'about b', lane: 'depot' },
      { op: 'add-edge', id: 'e-ab', from: 'a', to: 'b', label: 'leads to' },
      { op: 'add-edge', id: 'e-bc', from: 'b', to: 'c' },
    ]);
    expect(undone.applied).toEqual([
      { kind: 'node-added', id: 'b' },
      { kind: 'edge-added', id: 'e-ab' },
      { kind: 'edge-added', id: 'e-bc' },
    ]);
  });

  it('brings a removed lane back in its place, with its nodes in it', () => {
    const { entry, undone } = editAndUndo([{ op: 'remove-lane', id: 'depot' }]);
    expect(entry.reverse).toEqual([
      { op: 'add-lane', id: 'depot', label: 'Depot', before: 'road' },
      { op: 'set-node', id: 'a', lane: 'depot' },
      { op: 'set-node', id: 'b', lane: 'depot' },
    ]);
    expect(undone.board).toEqual(BEFORE);
  });

  it('gives a changed title back on undo, and the new one on redo', () => {
    const ops: BoardOp[] = [{ op: 'set-board', title: 'Checkout' }];
    const { edited, entry, undone, mint } = editAndUndo(ops);
    expect(edited.board.title).toBe('Checkout');
    expect(entry).toEqual({ forward: ops, reverse: [{ op: 'set-board', title: 'Flow' }] });
    expect(undone.board).toEqual(BEFORE);
    expect(applyMockBoardOps(undone.board, entry.forward, mint).board).toEqual(edited.board);
  });

  it('redoes an edge addition under the id it was given', () => {
    const { entry, undone, mint } = editAndUndo([
      { op: 'add-edge', from: 'a', to: 'c', label: 'skip' },
    ]);
    const redone = applyMockBoardOps(undone.board, entry.forward, mint);
    expect(redone.applied).toEqual([{ kind: 'edge-added', id: 'e-1' }]);
    // The undo of the redone addition still names it.
    expect(entry.reverse).toEqual([{ op: 'remove-edge', id: 'e-1' }]);
  });
});

describe('recordEdit', () => {
  it('clears redo and keeps the newest edits', () => {
    const entry: HistoryEntry = { forward: [], reverse: [] };
    let history: BoardHistory = { undo: [], redo: [entry] };
    for (let count = 0; count <= KEPT_EDITS; count += 1) {
      history = recordEdit(history, entry);
    }
    expect(history.redo).toEqual([]);
    expect(history.undo).toHaveLength(KEPT_EDITS);
  });
});
