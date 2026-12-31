import type { Board, BoardEntry, Comment, CommentTargetRef } from '@delta/wire-gen';

/**
 * One board file in a mock session's working directory: a board the server
 * reads, or a file it cannot read as one (listed with why, and answered `422`
 * when asked for).
 */
export type MockBoardFile =
  | { path: string; board: Board }
  | { path: string; unreadable: { kind: string; error: string } };

/**
 * One comment thread on a board, as the server's store keeps it: the node,
 * edge, lane or group it is about by kind and id, its comments oldest first, and
 * how many of them the person has read. A thread is unread for the person while it holds
 * an agent's comment past `personRead`. It is unresolved unless `resolved` says so.
 */
export interface MockCommentThread {
  id: string;
  target: CommentTargetRef;
  started_at: string;
  comments: Comment[];
  personRead: number;
  /** Whether the person resolved it; unresolved when left out. */
  resolved?: boolean;
}

/**
 * A digest of `text`, standing in for the server's SHA-256: FNV-1a, run from
 * two offsets for sixteen hex digits — the value is opaque to every reader,
 * so any stable digest will do.
 */
function mockDigest(text: string): string {
  const fnv = (offset: number) => {
    let hash = offset;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return `${fnv(0x811c9dc5)}${fnv(0x01234567)}`;
}

/**
 * The revision the mock reports for a board: a digest of its content, so it
 * changes exactly when the board does, like the server's SHA-256 of the file.
 */
export function mockBoardRevision(board: Board): string {
  return mockDigest(JSON.stringify(board));
}

/**
 * The version the mock reports for a board listing: a digest of its entries
 * and `truncated`, so it changes exactly when what the listing says does,
 * like the server's.
 */
export function mockBoardListVersion(boards: BoardEntry[], truncated: boolean): string {
  return mockDigest(JSON.stringify([boards, truncated]));
}

/**
 * The board the mock's first session starts with, so the board pane has
 * something to draw with no backend: a small request flow with a branch, a
 * note and labelled edges.
 */
export const mockArchitectureBoard: Board = {
  id: 'b-0a1b2c3d',
  title: 'Request flow',
  groups: [],
  lanes: [],
  nodes: [
    { id: 'browser', label: 'Browser', note: 'the web UI', lane: null, group: null },
    { id: 'server', label: 'delta-server', note: null, lane: null, group: null },
    { id: 'store', label: 'SQLite', note: 'sessions, threads, sends', lane: null, group: null },
    { id: 'pane', label: 'Agent pane', note: 'tmux', lane: null, group: null },
    { id: 'transcript', label: 'Transcript', note: null, lane: null, group: null },
  ],
  edges: [
    { id: 'e-1', from: 'browser', to: 'server', label: 'REST + /ws' },
    { id: 'e-2', from: 'server', to: 'store', label: null },
    { id: 'e-3', from: 'server', to: 'pane', label: 'types prompts' },
    { id: 'e-4', from: 'pane', to: 'transcript', label: 'writes' },
    { id: 'e-5', from: 'transcript', to: 'server', label: 'tailed' },
  ],
};
