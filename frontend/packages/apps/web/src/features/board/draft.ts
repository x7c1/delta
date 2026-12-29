import type { Board, BoardGroup, BoardLane, BoardNode } from '@delta/wire-gen';
import type { BoardItem } from './items';

/**
 * A node, a lane or a group the person is adding and has not confirmed yet:
 * drawn on the board, provisionally, while its name is typed, and written only
 * once it is confirmed (see `useBoardEditor`). Its id is chosen here, so what is
 * written keeps the place the draft was laid out at.
 */
export type BoardDraft = NodeDraft | LaneDraft | GroupDraft;

export interface NodeDraft {
  kind: 'node';
  /** The node, in the lane or the group it is added to, if any. */
  node: BoardNode;
  /** The node the draft is added after, joined to it by an edge; or `null`. */
  from: string | null;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** A lane being added, at the right end of the lanes in its group, or of those in no group. */
export interface LaneDraft {
  kind: 'lane';
  lane: BoardLane;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** A group being added, empty and in no group. */
export interface GroupDraft {
  kind: 'group';
  group: BoardGroup;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** The node, lane or group `draft` adds. */
export function draftItem(draft: BoardDraft): BoardItem {
  switch (draft.kind) {
    case 'node':
      return { kind: 'node', id: draft.node.id };
    case 'lane':
      return { kind: 'lane', id: draft.lane.id };
    case 'group':
      return { kind: 'group', id: draft.group.id };
  }
}

/** What `draft` was added from, selected again when it is dropped; or `null`. */
export function draftOrigin(draft: BoardDraft): BoardItem | null {
  if (draft.kind === 'node' && draft.from !== null) {
    return { kind: 'node', id: draft.from };
  }
  if (draft.kind === 'lane' && draft.lane.group !== null) {
    return { kind: 'group', id: draft.lane.group };
  }
  return null;
}

/** `draft` with its name confirmed as `label`, as it is posted. */
export function confirmed(draft: BoardDraft, label: string): BoardDraft {
  switch (draft.kind) {
    case 'node':
      return { ...draft, node: { ...draft.node, label }, posting: true };
    case 'lane':
      return { ...draft, lane: { ...draft.lane, label }, posting: true };
    case 'group':
      return { ...draft, group: { ...draft.group, label }, posting: true };
  }
}

/** Whether `board` holds what `draft` adds: it has been written. */
export function isWritten(board: Board, draft: BoardDraft): boolean {
  const { kind, id } = draftItem(draft);
  const items = { node: board.nodes, edge: board.edges, lane: board.lanes, group: board.groups };
  return items[kind].some((item) => item.id === id);
}

/** `draft`, in no lane or group when `board` no longer has the one it is added to. */
export function withoutMissingContainer(board: Board, draft: BoardDraft): BoardDraft {
  const kept = (items: readonly { id: string }[], id: string | null) =>
    items.some((item) => item.id === id) ? id : null;
  switch (draft.kind) {
    case 'node': {
      const { lane, group } = draft.node;
      return {
        ...draft,
        node: { ...draft.node, lane: kept(board.lanes, lane), group: kept(board.groups, group) },
      };
    }
    case 'lane':
      return { ...draft, lane: { ...draft.lane, group: kept(board.groups, draft.lane.group) } };
    case 'group':
      return draft;
  }
}

/** The id of the edge drawn to a draft, kept apart from board ids by its NUL. */
export const DRAFT_EDGE_ID = '\u0000draft-edge';

/**
 * What a draft is measured with while it has no name yet, so its box, column or
 * frame has room for the name input rather than the narrowest there is.
 */
const UNNAMED_DRAFT_LABEL = { node: 'New node', lane: 'New lane', group: 'New group' };

/** An id as the server mints one, `<prefix>-<token>`: a node's, a lane's or a group's. */
export function mintId(prefix: 'n' | 'l' | 'g', taken: readonly { id: string }[]): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const id = `${prefix}-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    if (!taken.some((item) => item.id === id)) {
      return id;
    }
  }
}

/**
 * `board` with `draft` drawn on it, measured by a stand-in name while it has
 * none: a group in no group; a lane at the right end of the lanes in its group,
 * or of those in no group; or a node, with the edge from the node it was added
 * after while that node is on the board. Once the lane or the group it is added
 * to has left the board, it is drawn in none. `board` as it is when there is no
 * draft, or when the board already holds it (it has been written).
 */
export function withDraft(board: Board, draft: BoardDraft | null): Board {
  if (draft === null || isWritten(board, draft)) {
    return board;
  }
  const held = withoutMissingContainer(board, draft);
  switch (held.kind) {
    case 'group': {
      const label = held.group.label || UNNAMED_DRAFT_LABEL.group;
      return { ...board, groups: [...board.groups, { ...held.group, label }] };
    }
    case 'lane': {
      const label = held.lane.label || UNNAMED_DRAFT_LABEL.lane;
      return { ...board, lanes: [...board.lanes, { ...held.lane, label }] };
    }
    case 'node': {
      const node = { ...held.node, label: held.node.label || UNNAMED_DRAFT_LABEL.node };
      const from = held.from;
      const joined = from !== null && board.nodes.some((other) => other.id === from);
      return {
        ...board,
        nodes: [...board.nodes, node],
        edges: joined
          ? [...board.edges, { id: DRAFT_EDGE_ID, from, to: node.id, label: null }]
          : board.edges,
      };
    }
  }
}
