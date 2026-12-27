import type { SessionId } from '@delta/model';
import type { BoardItem } from './items';

/**
 * How the reader left each board: where they had panned and zoomed to, the
 * item the comment drawer was open on, and its height. Kept per session and board
 * path, for coming back to a board from another tab, reopening the pane, or
 * reloading the page.
 *
 * Kept in memory and written through to `localStorage`, shortly after the last
 * change, since a pan changes it on every frame. Nothing subscribes to it: the
 * pane reads it when it shows a board.
 */
export interface KeptView {
  viewport: BoardViewport | null;
  comments: BoardItem | null;
  /** The height the reader gave the comment drawer, px, or `null` for its own. */
  commentsHeight: number | null;
}

/** The drawing's offset in the pane, in px, and its zoom. */
export interface BoardViewport {
  x: number;
  y: number;
  zoom: number;
}

export const BOARD_VIEWS_STORAGE_KEY = 'delta.board.views';

/** How long a write waits for further changes, ms. */
const WRITE_DEBOUNCE_MS = 300;

/** How many boards are kept in storage; the ones left longest ago are dropped. */
const STORED_VIEWS_LIMIT = 200;

const NOTHING_KEPT: KeptView = { viewport: null, comments: null, commentsHeight: null };

let views: Map<string, KeptView> | null = null;
let pendingWrite: ReturnType<typeof setTimeout> | undefined;

function keyOf(sessionId: SessionId, path: string): string {
  return `${sessionId}\u0000${path}`;
}

/** How the reader left the board at `path` in `sessionId`. */
export function keptView(sessionId: SessionId, path: string): KeptView {
  return loaded().get(keyOf(sessionId, path)) ?? NOTHING_KEPT;
}

/** Keep `change` of how the reader has the board at `path` in `sessionId`. */
export function keepView(sessionId: SessionId, path: string, change: Partial<KeptView>): void {
  const key = keyOf(sessionId, path);
  const all = loaded();
  const view = { ...(all.get(key) ?? NOTHING_KEPT), ...change };
  // Moved to the newest place, so the oldest are dropped first.
  all.delete(key);
  all.set(key, view);
  clearTimeout(pendingWrite);
  pendingWrite = setTimeout(write, WRITE_DEBOUNCE_MS);
}

function loaded(): Map<string, KeptView> {
  if (views === null) {
    views = read();
    // A reload within the debounce would lose the last change.
    window.addEventListener('pagehide', flush);
  }
  return views;
}

function flush(): void {
  if (pendingWrite !== undefined) {
    write();
  }
}

function write(): void {
  clearTimeout(pendingWrite);
  pendingWrite = undefined;
  try {
    window.localStorage.setItem(
      BOARD_VIEWS_STORAGE_KEY,
      JSON.stringify([...loaded()].slice(-STORED_VIEWS_LIMIT)),
    );
  } catch {
    // Storage may be unavailable (private mode, quota). The views in memory
    // still hold for the rest of the page load.
  }
}

/** The views stored by an earlier page load; anything malformed is dropped. */
function read(): Map<string, KeptView> {
  const kept = new Map<string, KeptView>();
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(BOARD_VIEWS_STORAGE_KEY) ?? '[]',
    );
    for (const entry of Array.isArray(parsed) ? (parsed as unknown[]) : []) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && isObject(entry[1])) {
        kept.set(entry[0], {
          viewport: viewportFrom(entry[1].viewport),
          comments: itemFrom(entry[1].comments),
          commentsHeight: heightFrom(entry[1].commentsHeight),
        });
      }
    }
  } catch {
    // Unreadable storage reads as nothing kept.
  }
  return kept;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function viewportFrom(value: unknown): BoardViewport | null {
  if (!isObject(value)) {
    return null;
  }
  const { x, y, zoom } = value;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom) && Number(zoom) > 0
    ? { x: Number(x), y: Number(y), zoom: Number(zoom) }
    : null;
}

function heightFrom(value: unknown): number | null {
  return Number.isFinite(value) && Number(value) > 0 ? Number(value) : null;
}

function itemFrom(value: unknown): BoardItem | null {
  if (!isObject(value) || typeof value.id !== 'string') {
    return null;
  }
  const { kind, id } = value;
  return kind === 'node' || kind === 'edge' || kind === 'lane' || kind === 'group'
    ? { kind, id }
    : null;
}

/** Write what is pending and read the stored views again, as a reload would. For tests. */
export function reloadKeptViews(): void {
  flush();
  views = null;
}

/** Forget every view, stored ones too. For tests, which share one module. */
export function forgetKeptViews(): void {
  clearTimeout(pendingWrite);
  pendingWrite = undefined;
  views = null;
  window.localStorage.removeItem(BOARD_VIEWS_STORAGE_KEY);
}
