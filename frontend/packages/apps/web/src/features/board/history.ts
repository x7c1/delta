import type {
  Board,
  BoardApplied,
  BoardEdge,
  BoardGroup,
  BoardLane,
  BoardNode,
  BoardOp,
} from '@delta/wire-gen';

/**
 * The person's undo and redo history of one board (see `useBoardWriter`):
 * the edits they confirmed in the pane, each as the batch that was applied
 * and the batch that reverses it. The agent's changes are never in it.
 *
 * A group, lane, node or edge that comes back — an undone removal, a redone
 * addition — is added under the id it had, so every entry keeps naming it as it
 * is, and the agent, which may have read that id, still finds it.
 */

/** One confirmed edit: the batch applied, and the batch that reverses it. */
export interface HistoryEntry {
  forward: BoardOp[];
  reverse: BoardOp[];
}

/** What holds a node: a lane, a group, or neither. */
type NodePlace = Pick<BoardNode, 'lane' | 'group'>;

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
 * - an added group, lane, node or edge is removed;
 * - a renamed node, a changed note, a changed edge label and a moved edge end
 *   go back to what `before` had;
 * - a renamed or moved group gets its label back and goes back into the group it
 *   was in;
 * - a renamed or moved lane gets its label back and goes back into the group it
 *   was in, at its place among its siblings;
 * - a node that changed lane or group goes back to the one it was in;
 * - a removed group comes back with its id, label, the group it was in and its
 *   place among its sibling groups, and what was directly in it goes back into
 *   it, its lanes in their order;
 * - a removed lane comes back with its id, label, group and place, and the nodes
 *   it held go back into it;
 * - a removed edge comes back with its id, ends and label;
 * - a removed node comes back with its id, label, note and lane or group, and every
 *   edge it took comes back with its id, ends and label;
 * - a changed board title goes back to the title `before` had.
 *
 * Groups, lanes and what holds each node are followed through the batch rather
 * than read from `before`: a reverse operation may name only a group or lane
 * that is on the board when it runs, and only a sibling as a lane's or a
 * group's `before`.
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
  let groups: BoardGroup[] = [...before.groups];
  let lanes: BoardLane[] = [...before.lanes];
  const places = new Map<string, NodePlace>(
    before.nodes.map(({ id, lane, group }) => [id, { lane, group }]),
  );
  const placeOf = (id: string): NodePlace => places.get(id) ?? { lane: null, group: null };
  const groupAt = (id: string) => {
    const at = groups.findIndex((candidate) => candidate.id === id);
    if (at === -1) {
      throw new Error(`the board has no group ${id} at this point of the edit`);
    }
    return at;
  };
  const laneAt = (id: string) => {
    const at = lanes.findIndex((candidate) => candidate.id === id);
    if (at === -1) {
      throw new Error(`the board has no lane ${id} at this point of the edit`);
    }
    return at;
  };
  /** The sibling group right after the group at `at`, or `null`. */
  const nextSiblingGroup = (at: number) =>
    groups.slice(at + 1).find((group) => group.group === groups[at].group)?.id ?? null;
  /** The sibling directly to the right of the lane at `at`, or `null`. */
  const nextSibling = (at: number) =>
    lanes.slice(at + 1).find((lane) => lane.group === lanes[at].group)?.id ?? null;
  /** Put `lane` in front of its sibling `next`, or at the right end. */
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
      case 'add-group':
        forward.push({ ...op, id });
        reverse.push([{ op: 'remove-group', id }]);
        groups.splice(op.before === undefined ? groups.length : groupAt(op.before), 0, {
          id,
          label: op.label,
          group: op.group ?? null,
        });
        break;
      case 'set-group': {
        forward.push(op);
        const at = groupAt(op.id);
        const { label, group } = groups[at];
        reverse.push([
          {
            op: 'set-group',
            id: op.id,
            ...(op.label === undefined ? {} : { label }),
            ...(op.group === undefined ? {} : { group }),
          },
        ]);
        groups[at] = {
          id: op.id,
          label: op.label ?? label,
          group: op.group === undefined ? group : op.group,
        };
        break;
      }
      case 'remove-group': {
        forward.push(op);
        const at = groupAt(op.id);
        const { label, group } = groups[at];
        // The sibling it stood in front of is still one once it is removed,
        // so it comes back in the same place among its siblings.
        const next = nextSiblingGroup(at);
        const left =
          done.kind === 'group-removed' ? done : { nodes: [], lanes: [], groups: [] };
        reverse.push([
          {
            op: 'add-group',
            id: op.id,
            label,
            ...(next === null ? {} : { before: next }),
            ...(group === null ? {} : { group }),
          },
          ...left.nodes.map((node): BoardOp => ({ op: 'set-node', id: node, group: op.id })),
          // Each goes to the right end of those before it, so they keep their order.
          ...left.lanes.map((lane): BoardOp => ({ op: 'set-lane', id: lane, group: op.id })),
          ...left.groups.map((inner): BoardOp => ({ op: 'set-group', id: inner, group: op.id })),
        ]);
        for (const node of left.nodes) {
          places.set(node, { lane: null, group });
        }
        lanes = [
          ...lanes.filter((lane) => lane.group !== op.id),
          ...lanes.filter((lane) => lane.group === op.id).map((lane) => ({ ...lane, group })),
        ];
        groups = groups
          .filter((candidate) => candidate.id !== op.id)
          .map((candidate) => (candidate.group === op.id ? { ...candidate, group } : candidate));
        break;
      }
      case 'add-lane':
        forward.push({ ...op, id });
        reverse.push([{ op: 'remove-lane', id }]);
        place({ id, label: op.label, group: op.group ?? null }, op.before ?? null);
        break;
      case 'set-lane': {
        forward.push(op);
        const at = laneAt(op.id);
        const lane = lanes[at];
        const group = op.group === undefined ? lane.group : op.group;
        const changesGroup = group !== lane.group;
        // Naming the lane itself is the same as leaving `before` out.
        const next = op.before === op.id ? undefined : op.before;
        const moves = changesGroup || next !== undefined;
        reverse.push([
          {
            op: 'set-lane',
            id: op.id,
            ...(op.label === undefined ? {} : { label: lane.label }),
            ...(moves ? { before: nextSibling(at) } : {}),
            ...(changesGroup ? { group: lane.group } : {}),
          },
        ]);
        const changed = { ...lane, label: op.label ?? lane.label, group };
        if (moves) {
          lanes.splice(at, 1);
          place(changed, next ?? null);
        } else {
          lanes[at] = changed;
        }
        break;
      }
      case 'remove-lane': {
        forward.push(op);
        const at = laneAt(op.id);
        const { label, group } = lanes[at];
        const next = nextSibling(at);
        const left = done.kind === 'lane-removed' ? done.nodes : [];
        reverse.push([
          {
            op: 'add-lane',
            id: op.id,
            label,
            ...(next === null ? {} : { before: next }),
            ...(group === null ? {} : { group }),
          },
          ...left.map((node): BoardOp => ({ op: 'set-node', id: node, lane: op.id })),
        ]);
        lanes = lanes.filter((lane) => lane.id !== op.id);
        for (const node of left) {
          places.set(node, { lane: null, group });
        }
        break;
      }
      case 'add-node':
        forward.push({ ...op, id });
        places.set(id, { lane: op.lane ?? null, group: op.group ?? null });
        reverse.push([{ op: 'remove-node', id }]);
        break;
      case 'set-node': {
        forward.push(op);
        const node = nodeOf(op.id);
        const from = placeOf(op.id);
        const to = placeAfter(from, op);
        reverse.push([
          {
            op: 'set-node',
            id: op.id,
            ...(op.label === undefined ? {} : { label: node.label }),
            ...(op.note === undefined ? {} : { note: node.note }),
            ...wayBack(from, to),
          },
        ]);
        places.set(op.id, to);
        break;
      }
      case 'remove-node': {
        forward.push(op);
        const node = nodeOf(op.id);
        const { lane, group } = placeOf(op.id);
        const taken = done.kind === 'node-removed' ? done.edges : [];
        reverse.push([
          {
            op: 'add-node',
            id: node.id,
            label: node.label,
            ...(node.note === null ? {} : { note: node.note }),
            ...(lane === null ? {} : { lane }),
            ...(group === null ? {} : { group }),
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

/**
 * Where a node that was at `from` is after a `set-node` with this `lane` and
 * `group`: going into one container leaves the other, and a `null` clears its
 * own field only.
 */
function placeAfter(
  from: NodePlace,
  { lane, group }: { lane?: string | null; group?: string | null },
): NodePlace {
  if (typeof lane === 'string') {
    return { lane, group: null };
  }
  if (typeof group === 'string') {
    return { lane: null, group };
  }
  return {
    lane: lane === null ? null : from.lane,
    group: group === null ? null : from.group,
  };
}

/** The fields of the `set-node` that takes a node from `to` back to `from`. */
function wayBack(from: NodePlace, to: NodePlace): Partial<NodePlace> {
  if (from.lane === to.lane && from.group === to.group) {
    return {};
  }
  if (from.lane !== null) {
    return { lane: from.lane };
  }
  if (from.group !== null) {
    return { group: from.group };
  }
  return to.lane !== null ? { lane: null } : { group: null };
}

/** The `add-edge` that brings `edge` back under its own id. */
function addEdge(edge: BoardEdge): BoardOp {
  const { id, from, to, label } = edge;
  return { op: 'add-edge', id, from, to, ...(label === null ? {} : { label }) };
}
