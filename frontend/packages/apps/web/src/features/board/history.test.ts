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
  lanes: [
    { id: 'shop', label: 'Shop' },
    { id: 'depot', label: 'Depot' },
    { id: 'road', label: 'Road' },
  ],
  nodes: [
    { id: 'a', label: 'A', note: 'about a', lane: 'depot' },
    { id: 'b', label: 'B', note: 'about b', lane: 'depot' },
    { id: 'c', label: 'C', note: null, lane: null },
  ],
  edges: [
    { id: 'e-ab', from: 'a', to: 'b', label: 'leads to' },
    { id: 'e-bc', from: 'b', to: 'c', label: null },
    { id: 'e-ca', from: 'c', to: 'a', label: 'back' },
  ],
};

/** A minting function as the server's: `n-1`, `e-2`, … */
function minter(): MintMockBoardId {
  let minted = 0;
  return (prefix) => {
    minted += 1;
    return `${prefix}-${minted}`;
  };
}

/** The board's lanes in order, its nodes by id, and its edges by their ends and labels. */
function shape(board: Board) {
  return {
    lanes: board.lanes,
    nodes: [...board.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: board.edges.map(({ from, to, label }) => `${from}->${to}:${label ?? ''}`).sort(),
  };
}

/**
 * Apply `ops` to `BEFORE` as the server would, record the entry, and apply
 * its reverse batch to the board after the edit.
 */
function editAndUndo(ops: BoardOp[]) {
  const mint = minter();
  const edited = applyMockBoardOps(BEFORE, ops, mint);
  const entry = historyEntry(BEFORE, ops, edited.applied);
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
