import type { Board, BoardLane, BoardNode } from '@delta/wire-gen';
import type { BoardItem } from './items';

/**
 * A node or a lane the person is adding and has not confirmed yet: drawn on
 * the board, provisionally, while its name is typed, and written only once it
 * is confirmed (see `useBoardEditor`). Its id is chosen here, so what is
 * written keeps the place the draft was laid out at.
 */
export type BoardDraft = NodeDraft | LaneDraft;

export interface NodeDraft {
  kind: 'node';
  /** The node, in the lane it is added to, if any. */
  node: BoardNode;
  /** The node the draft is added after, joined to it by an edge; or `null`. */
  from: string | null;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** A lane being added, at the right end. */
export interface LaneDraft {
  kind: 'lane';
  lane: BoardLane;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** The node or lane `draft` adds. */
export function draftItem(draft: BoardDraft): BoardItem {
  return { kind: draft.kind, id: draft.kind === 'node' ? draft.node.id : draft.lane.id };
}

/** `draft` with its name confirmed as `label`, as it is posted. */
export function confirmed(draft: BoardDraft, label: string): BoardDraft {
  return draft.kind === 'node'
    ? { ...draft, node: { ...draft.node, label }, posting: true }
    : { ...draft, lane: { ...draft.lane, label }, posting: true };
}

/** Whether `board` holds what `draft` adds: it has been written. */
export function isWritten(board: Board, draft: BoardDraft): boolean {
  const { id } = draftItem(draft);
  return (draft.kind === 'node' ? board.nodes : board.lanes).some((item) => item.id === id);
}

/** The id of the edge drawn to a draft, kept apart from board ids by its NUL. */
export const DRAFT_EDGE_ID = '\u0000draft-edge';

/**
 * What a draft is measured with while it has no name yet, so its box, or its
 * column, has room for the name input rather than the narrowest there is.
 */
const UNNAMED_DRAFT_LABEL = { node: 'New node', lane: 'New lane' };

/** An id as the server mints one, `<prefix>-<token>`: a node's or a lane's. */
export function mintId(prefix: 'n' | 'l', taken: (id: string) => boolean): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const id = `${prefix}-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    if (!taken(id)) {
      return id;
    }
  }
}

/**
 * `board` with `draft` drawn on it, measured by a stand-in name while it has
 * none: a lane at the right end, or a node, with the edge from the node it was
 * added after while that node is on the board. `board` as it is when there is
 * no draft, or when the board already holds it (it has been written).
 */
export function withDraft(board: Board, draft: BoardDraft | null): Board {
  if (draft === null || isWritten(board, draft)) {
    return board;
  }
  if (draft.kind === 'lane') {
    const label = draft.lane.label === '' ? UNNAMED_DRAFT_LABEL.lane : draft.lane.label;
    return { ...board, lanes: [...board.lanes, { ...draft.lane, label }] };
  }
  const node: BoardNode = {
    ...draft.node,
    label: draft.node.label === '' ? UNNAMED_DRAFT_LABEL.node : draft.node.label,
  };
  const from = draft.from;
  const joined = from !== null && board.nodes.some((other) => other.id === from);
  return {
    ...board,
    nodes: [...board.nodes, node],
    edges: joined
      ? [...board.edges, { id: DRAFT_EDGE_ID, from, to: node.id, label: null }]
      : board.edges,
  };
}
