import type { Board, BoardNode } from '@delta/wire-gen';

/**
 * A node the person is adding and has not confirmed yet: drawn on the board,
 * provisionally, while its name is typed, and written only once it is
 * confirmed (see `useBoardEditor`). Its id is chosen here, so the written
 * node keeps the place the draft was laid out at.
 */
export interface BoardDraft {
  node: BoardNode;
  /** The node the draft is added after, joined to it by an edge; or `null`. */
  from: string | null;
  /** Whether its name is confirmed and the batch adding it is posted. */
  posting: boolean;
}

/** The id of the edge drawn to a draft, kept apart from board ids by its NUL. */
export const DRAFT_EDGE_ID = '\u0000draft-edge';

/**
 * What a draft's box is measured with while it has no name yet, so the box
 * has room for the name input rather than the narrowest box a node gets.
 */
const UNNAMED_DRAFT_LABEL = 'New node';

/** A node id as the server accepts one: `[a-z0-9][a-z0-9-]*`. */
export function mintNodeId(taken: (id: string) => boolean): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const id = `n-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    if (!taken(id)) {
      return id;
    }
  }
}

/**
 * `board` with `draft` drawn on it: its node appended (measured by a stand-in
 * name while it has none), and the edge from the node it was added after,
 * while that node is on the board. `board` as it is when there is no draft,
 * or when the board already holds the draft's node (it has been written).
 */
export function withDraft(board: Board, draft: BoardDraft | null): Board {
  if (draft === null || board.nodes.some((node) => node.id === draft.node.id)) {
    return board;
  }
  const node: BoardNode = {
    ...draft.node,
    label: draft.node.label === '' ? UNNAMED_DRAFT_LABEL : draft.node.label,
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
