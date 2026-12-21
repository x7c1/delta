import { useEffect, useRef } from 'react';
import type { BoardEntry } from '@delta/wire-gen';
import { cn } from '@delta/ui-kit';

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

/**
 * The session's boards as a row of tabs, in the order given (the server's,
 * by path), the one at `selectedPath` chosen. Shown even for a single board,
 * so the header looks the same however many there are. The row never wraps,
 * which would take height from the drawing: when the tabs do not fit, it
 * scrolls sideways, and the chosen tab is brought into view whenever it
 * changes. A long title is cut at a fixed width; the tooltip has it in full.
 */
export function BoardTabs({
  boards,
  selectedPath,
  onChoose,
}: {
  boards: BoardEntry[];
  selectedPath: string;
  onChoose: (path: string) => void;
}) {
  const chosen = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selectedPath]);

  return (
    <div
      role="tablist"
      aria-label="Boards"
      data-testid="board-tabs"
      className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto overflow-y-hidden px-px py-0.5 [scrollbar-width:thin]"
    >
      {boards.map((entry) => {
        const selected = entry.path === selectedPath;
        return (
          <button
            key={entry.path}
            ref={selected ? chosen : undefined}
            type="button"
            role="tab"
            aria-selected={selected}
            title={tooltip(entry)}
            onClick={() => onChoose(entry.path)}
            data-testid={`board-tab-${entry.path}`}
            className={cn(
              'max-w-40 shrink-0 truncate rounded-sm px-3 py-1.5 text-caption font-medium transition',
              selected
                ? 'bg-accent/10 text-accent ring-1 ring-accent-disabled'
                : 'text-fg-muted hover:bg-surface-elevated hover:text-fg',
            )}
          >
            {boardName(entry, boards)}
          </button>
        );
      })}
    </div>
  );
}
