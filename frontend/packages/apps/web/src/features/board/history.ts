import type { Board, BoardApplied, BoardEdge, BoardOp } from '@delta/wire-gen';

/**
 * The person's undo and redo history of one board (see `useBoardWriter`):
 * the edits they confirmed in the pane, each as the batch that was applied
 * and the batch that reverses it. The agent's changes are never in it.
 *
 * A node or edge that comes back — an undone removal, a redone addition — is
 * added under the id it had, so every entry keeps naming it as it is, and the
 * agent, which may have read that id, still finds it.
 */

/** One confirmed edit: the batch applied, and the batch that reverses it. */
export interface HistoryEntry {
  forward: BoardOp[];
  reverse: BoardOp[];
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
 * - a renamed node, a changed note, a changed edge label and a moved edge end
 *   go back to what `before` had;
 * - a removed edge comes back with its id, ends and label;
 * - a removed node comes back with its id, label and note, and every edge it
 *   took comes back with its id, ends and label;
 * - a changed board title goes back to the title `before` had.
 */
export function historyEntry(
  before: Board,
  ops: readonly BoardOp[],
  applied: readonly BoardApplied[],
): HistoryEntry {
  const forward: BoardOp[] = [];
  const reverse: BoardOp[][] = [];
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
        forward.push({ ...op, id });
        reverse.push([{ op: 'remove-node', id }]);
        break;
      case 'set-node': {
        forward.push(op);
        const node = nodeOf(op.id);
        reverse.push([
          {
            op: 'set-node',
            id: op.id,
            ...(op.label === undefined ? {} : { label: node.label }),
            ...(op.note === undefined ? {} : { note: node.note }),
          },
        ]);
        break;
      }
      case 'remove-node': {
        forward.push(op);
        const node = nodeOf(op.id);
        const taken = done.kind === 'node-removed' ? done.edges : [];
        reverse.push([
          {
            op: 'add-node',
            id: node.id,
            label: node.label,
            ...(node.note === null ? {} : { note: node.note }),
          },
          ...taken.map((edgeId) => addEdge(edgeOf(edgeId))),
        ]);
        break;
      }
      case 'add-edge':
        forward.push({ ...op, id });
        reverse.push([{ op: 'remove-edge', id }]);
        break;
      case 'set-edge': {
        forward.push(op);
        const edge = edgeOf(op.id);
        reverse.push([
          {
            op: 'set-edge',
            id: op.id,
            ...(op.from === undefined ? {} : { from: edge.from }),
            ...(op.to === undefined ? {} : { to: edge.to }),
            ...(op.label === undefined ? {} : { label: edge.label }),
          },
        ]);
        break;
      }
      case 'remove-edge': {
        forward.push(op);
        reverse.push([addEdge(edgeOf(op.id))]);
        break;
      }
      case 'set-board':
        forward.push(op);
        reverse.push([{ op: 'set-board', title: before.title }]);
        break;
    }
  });
  return { forward, reverse: reverse.reverse().flat() };
}

/** `history` after a new edit: `entry` last to undo, nothing to redo. */
export function recordEdit(history: BoardHistory, entry: HistoryEntry): BoardHistory {
  return { undo: [...history.undo, entry].slice(-KEPT_EDITS), redo: [] };
}

/** The `add-edge` that brings `edge` back under its own id. */
function addEdge(edge: BoardEdge): BoardOp {
  const { id, from, to, label } = edge;
  return { op: 'add-edge', id, from, to, ...(label === null ? {} : { label }) };
}
