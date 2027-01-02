import { useEffect, useRef, useState } from 'react';
import type { BoardEntry } from '@delta/wire-gen';
import { cn, CrossIcon } from '@delta/ui-kit';
import { InlineText } from './InlineText';
import { useHiddenEnds, type HiddenEnds } from './useHiddenEnds';

/**
 * The name a board goes by in the pane: its title, with its path beside it
 * when another listed board has the same title, or just its path when the
 * file cannot be read (and so has no title).
 */
export function boardName(entry: BoardEntry, entries: BoardEntry[]): string {
  if (entry.state === 'unreadable') {
    return entry.path;
  }
  const shared = entries.some(
    (other) =>
      other !== entry &&
      other.state === 'readable' &&
      other.title === entry.title,
  );
  return shared ? `${entry.title} (${entry.path})` : entry.title;
}

/** A tab's tooltip: the board's full title and its path. */
function tooltip(entry: BoardEntry): string {
  return entry.state === 'unreadable' ? entry.path : `${entry.title}\n${entry.path}`;
}

/** The mask that fades the row out towards each end with more tabs past it. */
function fade({ left, right }: HiddenEnds): string | undefined {
  if (!left && !right) {
    return undefined;
  }
  const from = left ? 'transparent, black 2.5rem' : 'black';
  const to = right ? 'black calc(100% - 2.5rem), transparent' : 'black';
  return `linear-gradient(to right, ${from}, ${to})`;
}

/**
 * The session's boards as a row of tabs, in the order given (the server's,
 * by path), the one at `selectedPath` chosen. Shown even for a single board,
 * so the pane looks the same however many there are. The row never wraps,
 * which would take height from the drawing: when the tabs do not fit, it
 * scrolls sideways, by the wheel too, and the chosen tab is brought into view
 * whenever it changes. It shows no scrollbar, which would take height from the
 * tabs: the row fades out at an end with more tabs past it instead. A long title is cut at a fixed width; the tooltip has it in full.
 *
 * The tabs are joined into one card floating over the drawing, with a line
 * between them, as the drawing's tools are (see `DrawingTools`), and as tall as
 * one of those, with their border and shadow (board.css). The chosen tab is filled with the accent.
 *
 * Double-clicking a readable board's tab, when `onRetitle` is given, opens
 * its title in an input in place of the tab, as a node is renamed: Enter or
 * leaving the field confirms, Escape cancels. A confirmed title is trimmed,
 * and `onRetitle` is called with the board's path and the new title — or
 * with `null` when nothing is to change: cancelled, empty, or the same title.
 *
 * When `onDelete` is given, a tab shows a close-style `×` while it is
 * hovered or has the keyboard focus within it (the tab or the `×` itself),
 * as a browser's tab does. The tab keeps no room for it: it is laid over the
 * tab's end, and the name fades out under it; pressing
 * it calls `onDelete` with the board, which asks before anything is deleted.
 */
export function BoardTabs({
  boards,
  selectedPath,
  onChoose,
  onRetitle,
  onDelete,
}: {
  boards: BoardEntry[];
  selectedPath: string;
  onChoose: (path: string) => void;
  onRetitle?: (path: string, title: string | null) => void;
  onDelete?: (entry: BoardEntry) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const hidden = useHiddenEnds(row);
  const chosen = useRef<HTMLButtonElement>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  // The tab under the pointer and the tab holding the keyboard focus, each
  // of which shows its `×`.
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selectedPath]);

  return (
    <div className="delta-board-tabs pointer-events-auto flex h-[38px] min-w-0 overflow-hidden rounded-md bg-surface">
      <div
        role="tablist"
        aria-label="Boards"
        data-testid="board-tabs"
        ref={row}
        // A tab brought into view stops short of the fade.
        className="flex min-w-0 scroll-px-10 flex-nowrap items-stretch divide-x divide-border-default overflow-x-auto overflow-y-hidden scrollbar-none"
        style={{ maskImage: fade(hidden) }}
        // Nothing scrolls up or down here, so a plain wheel moves the row.
        onWheel={(event) => {
          if (event.deltaX === 0 && !event.shiftKey) {
            event.currentTarget.scrollLeft += event.deltaY;
          }
        }}
      >
        {boards.map((entry) => {
          const selected = entry.path === selectedPath;
          if (entry.path === editingPath && entry.state === 'readable' && onRetitle) {
            const current = entry.title;
            return (
              <InlineText
                key={entry.path}
                initial={current}
                placeholder="Board title"
                label="Board title"
                testId="board-title-input"
                className="w-40 shrink-0 rounded-md bg-surface px-3 text-caption font-medium text-fg ring-1 ring-inset ring-accent outline-none"
                onDone={(value) => {
                  setEditingPath(null);
                  const title = value?.trim() ?? '';
                  onRetitle(entry.path, title === '' || title === current ? null : title);
                }}
              />
            );
          }
          const name = boardName(entry, boards);
          const revealed = entry.path === hoveredPath || entry.path === focusedPath;
          return (
            <div
              key={entry.path}
              role="presentation"
              className="relative flex shrink-0 items-stretch"
              // `over` rather than `enter`: it fires again on the `×`, so moving
              // from the tab onto it keeps the tab hovered.
              onMouseOver={() => setHoveredPath(entry.path)}
              onMouseLeave={() => setHoveredPath((path) => (path === entry.path ? null : path))}
              // Only the keyboard's focus: a click focuses the tab too, and its
              // `×` would stay after the pointer has left.
              onFocus={(event) => {
                if (event.target.matches(':focus-visible')) {
                  setFocusedPath(entry.path);
                }
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setFocusedPath((path) => (path === entry.path ? null : path));
                }
              }}
            >
              <button
                ref={selected ? chosen : undefined}
                type="button"
                role="tab"
                aria-selected={selected}
                title={tooltip(entry)}
                onClick={() => onChoose(entry.path)}
                onDoubleClick={() => {
                  if (entry.state === 'readable' && onRetitle) {
                    onChoose(entry.path);
                    setEditingPath(entry.path);
                  }
                }}
                data-testid={`board-tab-${entry.path}`}
                className={cn(
                  // The outline is inside: the card clips what is outside a tab.
                  'max-w-48 shrink-0 px-3 text-caption font-medium transition-colors focus-visible:-outline-offset-2',
                  selected
                    ? 'bg-accent/15 text-accent'
                    : 'text-fg-muted hover:bg-surface-elevated-hover hover:text-fg',
                )}
              >
                <span
                  className={cn(
                    'block truncate',
                    // The `×` is laid over the tab's end, so the name fades out
                    // under it rather than running into it.
                    onDelete &&
                      revealed &&
                      '[mask-image:linear-gradient(to_left,transparent_0.75rem,black_1.75rem)]',
                  )}
                >
                  {name}
                </span>
              </button>
              {onDelete && (
                // Kept in the page while hidden, so the pointer moving from the
                // tab onto it never finds it gone; `visibility: hidden` also
                // keeps the keyboard and the accessibility tree off it.
                <button
                  type="button"
                  aria-label={`Delete board ${name}`}
                  title="Delete board"
                  style={revealed ? undefined : { visibility: 'hidden' }}
                  onClick={() => onDelete(entry)}
                  data-testid={`board-tab-delete-${entry.path}`}
                  // On a disc of its own: bare, it reads as a letter of the name.
                  className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full bg-fg/15 text-fg transition-colors hover:bg-danger/20 hover:text-danger"
                >
                  <CrossIcon size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
