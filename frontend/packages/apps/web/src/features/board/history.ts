import type { Board, BoardApplied, BoardOp } from '@delta/wire-gen';

/**
 * The person's undo and redo history of one board (see `useBoardWriter`):
 * the edits they confirmed in the pane, each as the batch that was applied
 * and the batch that reverses it. The agent's changes are never in it.
 *
 * Edge ids are always minted by Delta, so an edge that comes back — an undone
 * edge removal, a redone edge addition — gets a new id. A batch therefore
 * records, for each `add-edge`, the id of the edge it brings back; once the
 * answer names the new id, {@link renameEdges} rewrites every entry that
 * names the old one, so later steps still find that edge.
 */

/** A batch kept in the history. */
export interface HistoryBatch {
  ops: BoardOp[];
  /**
   * Per operation, the id of the edge an `add-edge` brings back (the one it
   * added before, or the one it restores); `null` for any other operation.
   */
  edges: (string | null)[];
}

/** One confirmed edit: the batch applied, and the batch that reverses it. */
export interface HistoryEntry {
  forward: HistoryBatch;
  reverse: HistoryBatch;
}

/** The edits that can be undone, oldest first, and those that can be redone. */
export interface BoardHistory {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

export const EMPTY_HISTORY: BoardHistory = { undo: [], redo: [] };

/** How many edits a board's history keeps; older ones are forgotten. */
export const KEPT_EDITS = 100;

/**
 * The history entry of `ops`, applied to `before` and answered with `applied`
 * (what each operation did, in order). The forward batch is `ops` with the
 * ids the answer gave them; the reverse batch undoes them in reverse order:
 *
 * - an added node or edge is removed;
 * - a renamed node, a changed note and a changed edge label go back to what
 *   `before` had;
 * - a removed edge comes back with its ends and label;
 * - a removed node comes back with its id, label and note, and every edge it
 *   took comes back with its ends and label.
 */
export function historyEntry(
  before: Board,
  ops: readonly BoardOp[],
  applied: readonly BoardApplied[],
): HistoryEntry {
  const forward: HistoryBatch = { ops: [], edges: [] };
  const reverse: HistoryBatch[] = [];
  const nodeOf = (id: string) => {
    const node = before.nodes.find((candidate) => candidate.id === id);
    if (node === undefined) {
      throw new Error(`the board before the edit has no node ${id}`);
    }
    return node;
  };
  const edgeOf = (id: string) => {
    const edge = before.edges.find((candidate) => candidate.id === id);
    if (edge === undefined) {
      throw new Error(`the board before the edit has no edge ${id}`);
    }
    return edge;
  };
  ops.forEach((op, index) => {
    const done = applied[index];
    const id = done?.id;
    if (id === undefined) {
      throw new Error(`the answer says nothing of operation ${index}`);
    }
    switch (op.op) {
      case 'add-node':
        push(forward, { ...op, id });
        reverse.push(batch([{ op: 'remove-node', id }]));
        break;
      case 'set-node': {
        push(forward, op);
        const node = nodeOf(op.id);
        reverse.push(
          batch([
            {
              op: 'set-node',
              id: op.id,
              ...(op.label === undefined ? {} : { label: node.label }),
              ...(op.note === undefined ? {} : { note: node.note }),
            },
          ]),
        );
        break;
      }
      case 'remove-node': {
        push(forward, op);
        const node = nodeOf(op.id);
        const back: HistoryBatch = batch([
          {
            op: 'add-node',
            id: node.id,
            label: node.label,
            ...(node.note === null ? {} : { note: node.note }),
          },
        ]);
        const taken = done.kind === 'node-removed' ? done.edges : [];
        for (const edgeId of taken) {
          const edge = edgeOf(edgeId);
          push(back, addEdge(edge.from, edge.to, edge.label), edgeId);
        }
        reverse.push(back);
        break;
      }
      case 'add-edge':
        push(forward, op, id);
        reverse.push(batch([{ op: 'remove-edge', id }]));
        break;
      case 'set-edge':
        push(forward, op);
        reverse.push(batch([{ op: 'set-edge', id: op.id, label: edgeOf(op.id).label }]));
        break;
      case 'remove-edge': {
        push(forward, op);
        const edge = edgeOf(op.id);
        reverse.push(batch([addEdge(edge.from, edge.to, edge.label)], [op.id]));
        break;
      }
    }
  });
  return {
    forward,
    reverse: reverse.reverse().reduce(
      (all, part) => ({ ops: [...all.ops, ...part.ops], edges: [...all.edges, ...part.edges] }),
      batch([]),
    ),
  };
}

/**
 * The edges `batch` brought back under new ids, answered with `applied`: old
 * id to new id, for each `add-edge` that names the edge it brings back.
 */
export function mintedEdges(
  batch: HistoryBatch,
  applied: readonly BoardApplied[],
): Map<string, string> {
  const renames = new Map<string, string>();
  batch.edges.forEach((old, index) => {
    const done = applied[index];
    if (old !== null && done?.kind === 'edge-added' && done.id !== old) {
      renames.set(old, done.id);
    }
  });
  return renames;
}

/** `history` with every edge id `renames` names replaced by its new id. */
export function renameEdges(
  history: BoardHistory,
  renames: ReadonlyMap<string, string>,
): BoardHistory {
  if (renames.size === 0) {
    return history;
  }
  const rename = (id: string) => renames.get(id) ?? id;
  const renameBatch = (batch: HistoryBatch): HistoryBatch => ({
    ops: batch.ops.map((op) =>
      op.op === 'set-edge' || op.op === 'remove-edge' ? { ...op, id: rename(op.id) } : op,
    ),
    edges: batch.edges.map((id) => (id === null ? null : rename(id))),
  });
  const renameEntry = (entry: HistoryEntry): HistoryEntry => ({
    forward: renameBatch(entry.forward),
    reverse: renameBatch(entry.reverse),
  });
  return { undo: history.undo.map(renameEntry), redo: history.redo.map(renameEntry) };
}

/** `history` after a new edit: `entry` last to undo, nothing to redo. */
export function recordEdit(history: BoardHistory, entry: HistoryEntry): BoardHistory {
  return { undo: [...history.undo, entry].slice(-KEPT_EDITS), redo: [] };
}

function batch(ops: BoardOp[], edges: (string | null)[] = ops.map(() => null)): HistoryBatch {
  return { ops, edges };
}

function push(target: HistoryBatch, op: BoardOp, edge: string | null = null): void {
  target.ops.push(op);
  target.edges.push(edge);
}

function addEdge(from: string, to: string, label: string | null): BoardOp {
  return { op: 'add-edge', from, to, ...(label === null ? {} : { label }) };
}
