import { describe, expect, it } from 'vitest';
import { applyMockBoardOps } from '@delta/api-mocks';
import type { Board, BoardOp } from '@delta/wire-gen';
import {
  EMPTY_HISTORY,
  KEPT_EDITS,
  historyEntry,
  mintedEdges,
  recordEdit,
  renameEdges,
  type BoardHistory,
  type HistoryEntry,
} from './history';

/**
 * a ("about a") → b ("leads to"), b → c, c → a: three nodes, three edges, so
 * removing `b` takes two edges with it.
 */
const BEFORE: Board = {
  id: 'b-1',
  title: 'Flow',
  nodes: [
    { id: 'a', label: 'A', note: 'about a' },
    { id: 'b', label: 'B', note: 'about b' },
    { id: 'c', label: 'C', note: null },
  ],
  edges: [
    { id: 'e-ab', from: 'a', to: 'b', label: 'leads to' },
    { id: 'e-bc', from: 'b', to: 'c', label: null },
    { id: 'e-ca', from: 'c', to: 'a', label: 'back' },
  ],
};

/** A minting function as the server's: `n-1`, `e-2`, … */
function minter() {
  let minted = 0;
  return (prefix: 'n' | 'e') => {
    minted += 1;
    return `${prefix}-${minted}`;
  };
}

/** The board's nodes by id, and its edges by their ends and labels. */
function shape(board: Board) {
  return {
    nodes: [...board.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: board.edges.map(({ from, to, label }) => `${from}->${to}:${label ?? ''}`).sort(),
  };
}

/**
 * Apply `ops` to `BEFORE` as the server would, record the entry, and apply
 * its reverse batch to the board after the edit: the entry returned names
 * the edges the undo brought back by their new ids.
 */
function editAndUndo(ops: BoardOp[]) {
  const mint = minter();
  const edited = applyMockBoardOps(BEFORE, ops, mint);
  const recorded = historyEntry(BEFORE, ops, edited.applied);
  const undone = applyMockBoardOps(edited.board, recorded.reverse.ops, mint);
  const [entry] = renameEdges(
    { undo: [recorded], redo: [] },
    mintedEdges(recorded.reverse, undone.applied),
  ).undo;
  return { edited, recorded, entry, undone, mint };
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
    ['removes an edge', [{ op: 'remove-edge', id: 'e-ab' }]],
    ['removes a node with its edges and note', [{ op: 'remove-node', id: 'b' }]],
  ];

  it.each(edits)('reverses an edit that %s', (_, ops) => {
    const { edited, undone } = editAndUndo(ops);
    expect(shape(edited.board)).not.toEqual(shape(BEFORE));
    expect(shape(undone.board)).toEqual(shape(BEFORE));
  });

  it.each(edits)('redoes an edit that %s after its undo', (_, ops) => {
    const { edited, entry, undone, mint } = editAndUndo(ops);
    const redone = applyMockBoardOps(undone.board, entry.forward.ops, mint);
    expect(shape(redone.board)).toEqual(shape(edited.board));
  });

  it('gives the forward batch the ids the answer gave', () => {
    const ops: BoardOp[] = [{ op: 'add-node', label: 'New' }];
    const { recorded: entry } = editAndUndo(ops);
    expect(entry.forward.ops).toEqual([{ op: 'add-node', id: 'n-1', label: 'New' }]);
    expect(entry.reverse.ops).toEqual([{ op: 'remove-node', id: 'n-1' }]);
  });

  it('names the edges each batch brings back', () => {
    const added = editAndUndo([{ op: 'add-edge', from: 'a', to: 'c' }]).recorded;
    expect(added.forward.edges).toEqual(['e-1']);
    expect(added.reverse.ops).toEqual([{ op: 'remove-edge', id: 'e-1' }]);

    const removed = editAndUndo([{ op: 'remove-node', id: 'b' }]).recorded;
    expect(removed.reverse.ops[0]).toEqual({
      op: 'add-node',
      id: 'b',
      label: 'B',
      note: 'about b',
    });
    expect(removed.reverse.edges).toEqual([null, 'e-ab', 'e-bc']);
  });
});

describe('renameEdges', () => {
  it('rewrites every entry naming an edge that came back under a new id', () => {
    // Remove e-ab, then relabel e-bc: undoing the removal mints e-ab anew.
    const mint = minter();
    const removal: BoardOp[] = [{ op: 'remove-edge', id: 'e-ab' }];
    const first = applyMockBoardOps(BEFORE, removal, mint);
    let history: BoardHistory = recordEdit(
      EMPTY_HISTORY,
      historyEntry(BEFORE, removal, first.applied),
    );
    const relabel: BoardOp[] = [{ op: 'set-edge', id: 'e-bc', label: 'then' }];
    const second = applyMockBoardOps(first.board, relabel, mint);
    history = recordEdit(history, historyEntry(first.board, relabel, second.applied));
    // A third entry naming e-ab, as a later edit of the restored edge would.
    const later: HistoryEntry = {
      forward: { ops: [{ op: 'set-edge', id: 'e-ab', label: 'x' }], edges: [null] },
      reverse: { ops: [{ op: 'set-edge', id: 'e-ab', label: 'leads to' }], edges: [null] },
    };
    history = { ...history, redo: [later] };

    const restore = history.undo[0].reverse;
    const restored = applyMockBoardOps(second.board, restore.ops, mint);
    const renames = mintedEdges(restore, restored.applied);
    expect(renames).toEqual(new Map([['e-ab', 'e-1']]));

    const renamed = renameEdges(history, renames);
    expect(renamed.undo[0].forward.ops).toEqual([{ op: 'remove-edge', id: 'e-1' }]);
    expect(renamed.undo[0].reverse.edges).toEqual(['e-1']);
    expect(renamed.undo[1]).toEqual(history.undo[1]);
    expect(renamed.redo[0].forward.ops).toEqual([{ op: 'set-edge', id: 'e-1', label: 'x' }]);
    expect(renamed.redo[0].reverse.ops).toEqual([
      { op: 'set-edge', id: 'e-1', label: 'leads to' },
    ]);
    // The redone removal finds the edge under its new id.
    const again = applyMockBoardOps(restored.board, renamed.undo[0].forward.ops, mint);
    expect(again.board.edges.some((edge) => edge.from === 'a' && edge.to === 'b')).toBe(false);
  });

  it('renames the edge a redone addition mints', () => {
    const mint = minter();
    const ops: BoardOp[] = [{ op: 'add-edge', from: 'a', to: 'c', label: 'skip' }];
    const added = applyMockBoardOps(BEFORE, ops, mint);
    const entry = historyEntry(BEFORE, ops, added.applied);
    const undone = applyMockBoardOps(added.board, entry.reverse.ops, mint);
    const redone = applyMockBoardOps(undone.board, entry.forward.ops, mint);
    const renamed = renameEdges(
      { undo: [entry], redo: [] },
      mintedEdges(entry.forward, redone.applied),
    );
    expect(renamed.undo[0].reverse.ops).toEqual([{ op: 'remove-edge', id: 'e-2' }]);
    expect(renamed.undo[0].forward.edges).toEqual(['e-2']);
  });

  it('leaves the history as it is when nothing was renamed', () => {
    const history: BoardHistory = { undo: [], redo: [] };
    expect(renameEdges(history, new Map())).toBe(history);
  });
});

describe('recordEdit', () => {
  it('clears redo and keeps the newest edits', () => {
    const entry: HistoryEntry = {
      forward: { ops: [], edges: [] },
      reverse: { ops: [], edges: [] },
    };
    let history: BoardHistory = { undo: [], redo: [entry] };
    for (let count = 0; count <= KEPT_EDITS; count += 1) {
      history = recordEdit(history, entry);
    }
    expect(history.redo).toEqual([]);
    expect(history.undo).toHaveLength(KEPT_EDITS);
  });
});
