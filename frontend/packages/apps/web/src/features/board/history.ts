import type { Board, BoardApplied, BoardEdge, BoardLane, BoardOp } from '@delta/wire-gen';

/**
 * The person's undo and redo history of one board (see `useBoardWriter`):
 * the edits they confirmed in the pane, each as the batch that was applied
 * and the batch that reverses it. The agent's changes are never in it.
 *
 * A lane, node or edge that comes back — an undone removal, a redone addition — is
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
 * - an added lane, node or edge is removed;
 * - a renamed node, a changed note, a changed edge label and a moved edge end
 *   go back to what `before` had;
 * - a renamed or moved lane gets its label and place back, and a node whose
 *   lane changed goes back to the lane it was in;
 * - a removed lane comes back with its id, label and place, and the nodes it
 *   held go back into it;
 * - a removed edge comes back with its id, ends and label;
 * - a removed node comes back with its id, label, note and lane, and every edge it
 *   took comes back with its id, ends and label;
 * - a changed board title goes back to the title `before` had.
 *
 * Lanes are followed through the batch rather than read from `before`: a
 * reverse operation may name only a lane that is on the board when it runs.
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
  let lanes: BoardLane[] = [...before.lanes];
  const laneOf = new Map(before.nodes.map((node) => [node.id, node.lane]));
  const laneAt = (id: string) => {
    const at = lanes.findIndex((candidate) => candidate.id === id);
    if (at === -1) {
      throw new Error(`the board has no lane ${id} at this point of the edit`);
    }
    return at;
  };
  /** Put `lane` in front of the lane `next`, or at the right end. */
  const place = (lane: BoardLane, next: string | null) => {
    lanes.splice(next === null ? lanes.length : laneAt(next), 0, lane);
  };
  ops.forEach((op, index) => {
    const done = applied[index];
    const id = done?.id;
    if (id === undefined) {
      throw new Error(`the answer says nothing of operation ${index}`);
    }
    switch (op.op) {
      case 'add-lane':
        forward.push({ ...op, id });
        reverse.push([{ op: 'remove-lane', id }]);
        place({ id, label: op.label }, op.before ?? null);
        break;
      case 'set-lane': {
        forward.push(op);
        const at = laneAt(op.id);
        const lane = lanes[at];
        reverse.push([
          {
            op: 'set-lane',
            id: op.id,
            ...(op.label === undefined ? {} : { label: lane.label }),
            ...(op.before === undefined ? {} : { before: lanes[at + 1]?.id ?? null }),
          },
        ]);
        lanes[at] = { ...lane, label: op.label ?? lane.label };
        if (op.before !== undefined && op.before !== op.id) {
          const [moved] = lanes.splice(at, 1);
          place(moved, op.before);
        }
        break;
      }
      case 'remove-lane': {
        forward.push(op);
        const at = laneAt(op.id);
        const { label } = lanes[at];
        const next = lanes[at + 1]?.id;
        const left = done.kind === 'lane-removed' ? done.nodes : [];
        reverse.push([
          { op: 'add-lane', id: op.id, label, ...(next === undefined ? {} : { before: next }) },
          ...left.map((node): BoardOp => ({ op: 'set-node', id: node, lane: op.id })),
        ]);
        lanes = lanes.filter((lane) => lane.id !== op.id);
        for (const node of left) {
          laneOf.set(node, null);
        }
        break;
      }
      case 'add-node':
        forward.push({ ...op, id });
        laneOf.set(id, op.lane ?? null);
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
            ...(op.lane === undefined ? {} : { lane: laneOf.get(op.id) ?? null }),
          },
        ]);
        if (op.lane !== undefined) {
          laneOf.set(op.id, op.lane);
        }
        break;
      }
      case 'remove-node': {
        forward.push(op);
        const node = nodeOf(op.id);
        const lane = laneOf.get(op.id) ?? null;
        const taken = done.kind === 'node-removed' ? done.edges : [];
        reverse.push([
          {
            op: 'add-node',
            id: node.id,
            label: node.label,
            ...(node.note === null ? {} : { note: node.note }),
            ...(lane === null ? {} : { lane }),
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
