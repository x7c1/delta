import type { Board, BoardApplied, BoardLane, BoardOp } from '@delta/wire-gen';

/** A batch the mock refuses, as the server would: the rule and the operation. */
export class MockBoardOpsRefused extends Error {
  constructor(
    readonly kind: string,
    readonly index: number,
    message: string,
  ) {
    super(`operation ${index}: ${message}`);
  }
}

/** The Unicode line terminators, which no label may hold. */
const LINE_BREAKS = new Set(['\n', '\u000b', '\u000c', '\r', '\u0085', '\u2028', '\u2029']);

/** A group, lane, node or edge id as the server accepts one. */
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Mints an id as the server does, `<prefix>-<token>`: a group's, a lane's, a node's or an edge's. */
export type MintMockBoardId = (prefix: 'g' | 'l' | 'n' | 'e') => string;

/**
 * Apply `ops` to `board` in order, all or nothing, as the server does: the
 * changed board and what each operation did, or {@link MockBoardOpsRefused}
 * for the first operation that breaks a rule. Ids are minted from `mint`.
 * The text rules (no empty text, no line break in a title or label) are
 * checked; the size limits are not.
 */
export function applyMockBoardOps(
  board: Board,
  ops: readonly BoardOp[],
  mint: MintMockBoardId,
): { board: Board; applied: BoardApplied[] } {
  let title = board.title;
  let groups = [...board.groups];
  let lanes = [...board.lanes];
  let nodes = [...board.nodes];
  let edges = [...board.edges];
  const applied: BoardApplied[] = [];
  ops.forEach((op, index) => {
    const refuse = (kind: string, message: string): never => {
      throw new MockBoardOpsRefused(kind, index, message);
    };
    const checkText = (text: string, what: string) => {
      if (text.trim() === '') {
        refuse('empty_text', `${what} is empty`);
      }
      if ([...text].some((char) => LINE_BREAKS.has(char))) {
        refuse('line_break', `${what} contains a line break`);
      }
    };
    const groupAt = (id: string) => {
      const at = groups.findIndex((group) => group.id === id);
      return at === -1 ? refuse('unknown_group', `no group ${JSON.stringify(id)}`) : at;
    };
    const checkGroup = (id: string | null | undefined) => {
      if (id !== undefined && id !== null) {
        groupAt(id);
      }
    };
    const laneAt = (id: string) => {
      const at = lanes.findIndex((lane) => lane.id === id);
      return at === -1 ? refuse('unknown_lane', `no lane ${JSON.stringify(id)}`) : at;
    };
    const nodeAt = (id: string) => {
      const at = nodes.findIndex((node) => node.id === id);
      return at === -1 ? refuse('unknown_node', `no node ${JSON.stringify(id)}`) : at;
    };
    const edgeAt = (id: string) => {
      const at = edges.findIndex((edge) => edge.id === id);
      return at === -1 ? refuse('unknown_edge', `no edge ${JSON.stringify(id)}`) : at;
    };
    /** Put `lane`, which is not among the lanes, before a sibling or at the right end. */
    const placeLane = (lane: BoardLane, before: string | null) => {
      const at = before === null ? lanes.length : laneAt(before);
      if (before !== null && lanes[at].group !== lane.group) {
        refuse(
          'lane_not_sibling',
          `lane ${JSON.stringify(before)} is not in the group of lane ${JSON.stringify(lane.id)}`,
        );
      }
      lanes.splice(at, 0, lane);
    };
    const checkOneContainer = (
      id: string,
      { lane, group }: { lane?: string | null; group?: string | null },
    ) => {
      if (typeof lane === 'string' && typeof group === 'string') {
        refuse('two_containers', `node ${JSON.stringify(id)} has both a lane and a group`);
      }
      if (typeof lane === 'string') {
        laneAt(lane);
      }
      checkGroup(group);
    };
    switch (op.op) {
      case 'add-group': {
        const id = op.id ?? mint('g');
        if (!ID.test(id)) {
          refuse('invalid_id', `invalid group id ${JSON.stringify(id)}`);
        }
        if (groups.some((group) => group.id === id)) {
          refuse('duplicate_group', `a group ${JSON.stringify(id)} already exists`);
        }
        checkText(op.label, `the label of group ${JSON.stringify(id)}`);
        checkGroup(op.group);
        const group = { id, label: op.label, group: op.group ?? null };
        const before = op.before ?? null;
        const at = before === null ? groups.length : groupAt(before);
        if (before !== null && groups[at].group !== group.group) {
          refuse(
            'group_not_sibling',
            `group ${JSON.stringify(before)} is not in the group of group ${JSON.stringify(id)}`,
          );
        }
        groups.splice(at, 0, group);
        applied.push({ kind: 'group-added', id });
        break;
      }
      case 'set-group': {
        const at = groupAt(op.id);
        if (op.label !== undefined) {
          checkText(op.label, `the label of group ${JSON.stringify(op.id)}`);
        }
        checkGroup(op.group);
        for (let outer = op.group ?? null; outer !== null; outer = groups[groupAt(outer)].group) {
          if (outer === op.id) {
            refuse('group_cycle', `group ${JSON.stringify(op.id)} is inside itself`);
          }
        }
        groups[at] = {
          ...groups[at],
          ...(op.label === undefined ? {} : { label: op.label }),
          ...(op.group === undefined ? {} : { group: op.group }),
        };
        applied.push({ kind: 'group-set', id: op.id });
        break;
      }
      case 'remove-group': {
        const { group } = groups[groupAt(op.id)];
        const isIn = (member: { group: string | null }) => member.group === op.id;
        const out = <T extends { group: string | null }>(member: T): T =>
          isIn(member) ? { ...member, group } : member;
        const ids = (members: { id: string; group: string | null }[]) =>
          members.filter(isIn).map((member) => member.id);
        groups = groups.filter((candidate) => candidate.id !== op.id);
        applied.push({
          kind: 'group-removed',
          id: op.id,
          nodes: ids(nodes),
          lanes: ids(lanes),
          groups: ids(groups),
          group,
        });
        nodes = nodes.map(out);
        lanes = [...lanes.filter((lane) => !isIn(lane)), ...lanes.filter(isIn).map(out)];
        groups = groups.map(out);
        break;
      }
      case 'add-lane': {
        const id = op.id ?? mint('l');
        if (!ID.test(id)) {
          refuse('invalid_id', `invalid lane id ${JSON.stringify(id)}`);
        }
        if (lanes.some((lane) => lane.id === id)) {
          refuse('duplicate_lane', `a lane ${JSON.stringify(id)} already exists`);
        }
        checkText(op.label, `the label of lane ${JSON.stringify(id)}`);
        checkGroup(op.group);
        placeLane({ id, label: op.label, group: op.group ?? null }, op.before ?? null);
        applied.push({ kind: 'lane-added', id });
        break;
      }
      case 'set-lane': {
        const at = laneAt(op.id);
        if (op.label !== undefined) {
          checkText(op.label, `the label of lane ${JSON.stringify(op.id)}`);
          lanes[at] = { ...lanes[at], label: op.label };
        }
        checkGroup(op.group);
        const changesGroup = op.group !== undefined && op.group !== lanes[at].group;
        // Naming the lane itself is the same as leaving `before` out.
        const before = op.before === op.id ? undefined : op.before;
        if (changesGroup || before !== undefined) {
          const [lane] = lanes.splice(at, 1);
          placeLane(changesGroup ? { ...lane, group: op.group ?? null } : lane, before ?? null);
        }
        applied.push({ kind: 'lane-set', id: op.id });
        break;
      }
      case 'remove-lane': {
        const { group } = lanes[laneAt(op.id)];
        const left = nodes.filter((node) => node.lane === op.id).map((node) => node.id);
        lanes = lanes.filter((lane) => lane.id !== op.id);
        nodes = nodes.map((node) => (node.lane === op.id ? { ...node, lane: null, group } : node));
        applied.push({ kind: 'lane-removed', id: op.id, nodes: left, group });
        break;
      }
      case 'add-node': {
        const id = op.id ?? mint('n');
        if (!ID.test(id)) {
          refuse('invalid_id', `invalid node id ${JSON.stringify(id)}`);
        }
        if (nodes.some((node) => node.id === id)) {
          refuse('duplicate_node', `a node ${JSON.stringify(id)} already exists`);
        }
        checkText(op.label, `the label of node ${JSON.stringify(id)}`);
        checkOneContainer(id, op);
        nodes.push({
          id,
          label: op.label,
          note: op.note ?? null,
          lane: op.lane ?? null,
          group: op.group ?? null,
        });
        applied.push({ kind: 'node-added', id });
        break;
      }
      case 'set-node': {
        const at = nodeAt(op.id);
        if (op.label !== undefined) {
          checkText(op.label, `the label of node ${JSON.stringify(op.id)}`);
        }
        checkOneContainer(op.id, op);
        nodes[at] = {
          ...nodes[at],
          ...(op.label === undefined ? {} : { label: op.label }),
          ...(op.note === undefined ? {} : { note: op.note }),
          // Going into one container leaves the other; a null clears its own field.
          ...(typeof op.group === 'string' || op.lane === null ? { lane: null } : {}),
          ...(typeof op.lane === 'string' || op.group === null ? { group: null } : {}),
          ...(typeof op.lane === 'string' ? { lane: op.lane } : {}),
          ...(typeof op.group === 'string' ? { group: op.group } : {}),
        };
        applied.push({ kind: 'node-set', id: op.id });
        break;
      }
      case 'remove-node': {
        nodeAt(op.id);
        const taken = edges.filter((edge) => edge.from === op.id || edge.to === op.id);
        nodes = nodes.filter((node) => node.id !== op.id);
        edges = edges.filter((edge) => !taken.includes(edge));
        applied.push({ kind: 'node-removed', id: op.id, edges: taken.map((edge) => edge.id) });
        break;
      }
      case 'add-edge': {
        nodeAt(op.from);
        nodeAt(op.to);
        const id = op.id ?? mint('e');
        if (!ID.test(id)) {
          refuse('invalid_id', `invalid edge id ${JSON.stringify(id)}`);
        }
        if (edges.some((edge) => edge.id === id)) {
          refuse('duplicate_edge', `an edge ${JSON.stringify(id)} already exists`);
        }
        if (op.label !== undefined) {
          checkText(op.label, `the label of edge ${JSON.stringify(id)}`);
        }
        edges.push({ id, from: op.from, to: op.to, label: op.label ?? null });
        applied.push({ kind: 'edge-added', id });
        break;
      }
      case 'set-edge': {
        const at = edgeAt(op.id);
        if (op.from !== undefined) {
          nodeAt(op.from);
        }
        if (op.to !== undefined) {
          nodeAt(op.to);
        }
        if (op.label !== undefined && op.label !== null) {
          checkText(op.label, `the label of edge ${JSON.stringify(op.id)}`);
        }
        edges[at] = {
          ...edges[at],
          ...(op.from === undefined ? {} : { from: op.from }),
          ...(op.to === undefined ? {} : { to: op.to }),
          ...(op.label === undefined ? {} : { label: op.label }),
        };
        applied.push({ kind: 'edge-set', id: op.id });
        break;
      }
      case 'remove-edge': {
        edgeAt(op.id);
        edges = edges.filter((edge) => edge.id !== op.id);
        applied.push({ kind: 'edge-removed', id: op.id });
        break;
      }
      case 'set-board': {
        checkText(op.title, 'the board title');
        title = op.title;
        applied.push({ kind: 'board-set', id: board.id });
        break;
      }
    }
  });
  return { board: { ...board, title, groups, lanes, nodes, edges }, applied };
}
