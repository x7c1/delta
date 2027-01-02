import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useReactFlow, useViewportStore, type Viewport } from '@xyflow/react';
import type { BoardGroup, BoardLane } from '@delta/wire-gen';
import { CrossIcon, PlusIcon } from '@delta/ui-kit';
import { AddLaneIcon, ArrowLeftIcon, ArrowRightIcon, PencilIcon, DiscussionIcon } from './BoardIcons';
import { buttonColumns, leftClearOf } from './buttonColumns';
import { BOARD_TOP_ROOM } from './fitView';
import { GroupMenu, NodeContainerMenu } from './ContainerMenu';
import type { Container } from './containers';
import type { Rect, Size } from './layout';
import { useIdleToolbar } from './useIdleToolbar';
import { useTrackMove } from './viewMotion';

/** The toolbar's distance from what it acts on, and the least from the pane's edge, px. */
const TOOLBAR_GAP = 8;
const PANE_MARGIN = 6;

const BUTTON =
  'rounded-sm p-1 enabled:hover:bg-surface-elevated-hover disabled:cursor-not-allowed disabled:opacity-40';
const DANGER_BUTTON = `${BUTTON} text-danger enabled:hover:bg-danger/10`;

/**
 * A small toolbar just above `rect` — below it when there is no room above —
 * centred on it, in screen pixels (it does not scale with the zoom) and never
 * outside the pane nor under a column of buttons at its left (see
 * `buttonColumns`). It is out of sight while the pointer is elsewhere (see
 * `useIdleToolbar`), or while `away`, yet still reached by the keyboard. When it is
 * taken away while it has the focus, the drawing takes the focus, so that its keys
 * still work. Rendered inside React Flow, whose viewport it follows.
 */
function FloatingToolbar({
  rect,
  label,
  testId,
  away,
  children,
}: {
  /** What the toolbar acts on, in flow coordinates. */
  rect: Rect;
  /** The toolbar's accessible name. */
  label: string;
  testId: string;
  /** Whether it stays out of sight, wherever the pointer is. */
  away: boolean;
  children: ReactNode;
}) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const ref = useRef<HTMLDivElement>(null);
  const idle = useIdleToolbar(ref);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [columns, setColumns] = useState<Rect[]>([]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const keep = (width: number, height: number) => (current: Size) =>
      current.width === width && current.height === height ? current : { width, height };
    setSize(keep(element.offsetWidth, element.offsetHeight));
    const now = buttonColumns(element);
    setColumns((current) => (sameRects(current, now) ? current : now));
  });
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element?.contains(document.activeElement)) {
        element.closest<HTMLElement>('.delta-board')?.focus({ preventScroll: true });
      }
    };
  }, []);

  const top = rect.y * zoom + y;
  const bottom = (rect.y + rect.height) * zoom + y;
  const above = top - TOOLBAR_GAP - size.height >= BOARD_TOP_ROOM + PANE_MARGIN;
  const placedTop = clamp(
    above ? top - TOOLBAR_GAP - size.height : bottom + TOOLBAR_GAP,
    paneHeight - PANE_MARGIN - size.height,
  );
  const centred = (rect.x + rect.width / 2) * zoom + x - size.width / 2;
  const maxLeft = paneWidth - PANE_MARGIN - size.width;
  const left = clamp(
    leftClearOf({ x: clamp(centred, maxLeft), y: placedTop, ...size }, columns, PANE_MARGIN),
    maxLeft,
  );

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      data-testid={testId}
      data-placement={above ? 'above' : 'below'}
      data-idle={idle || undefined}
      data-away={away || undefined}
      className="delta-board-toolbar absolute flex gap-0.5 whitespace-nowrap rounded-md border border-border-strong bg-surface p-0.5 text-body text-fg shadow-md"
      style={{ left, top: placedTop }}
    >
      {children}
    </div>
  );
}

function sameRects(a: readonly Rect[], b: readonly Rect[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      ({ x, y, width, height }, index) =>
        x === b[index].x && y === b[index].y && width === b[index].width && height === b[index].height,
    )
  );
}

/** One action of a toolbar: an icon, or a short word, named by `label`. */
function ToolbarButton({
  label,
  danger = false,
  disabled = false,
  onClick,
  children,
}: {
  /** Its accessible name and tooltip; also its text when it has no icon. */
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={children === undefined ? undefined : label}
      title={label}
      disabled={disabled}
      className={`inline-flex items-center justify-center ${danger ? DANGER_BUTTON : BUTTON}`}
      onClick={onClick}
    >
      {children ?? label}
    </button>
  );
}

/** The size of a toolbar's icons: a little smaller than a comment badge. */
const ICON_SIZE = 20;

/** The discussion button: opens the comment drawer on what is selected. */
function DiscussionsButton({ onClick }: { onClick: () => void }) {
  return (
    <ToolbarButton label="Discussions" onClick={onClick}>
      <DiscussionIcon size={ICON_SIZE} />
    </ToolbarButton>
  );
}

/** The remove button, a cross in the danger colour. */
function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <ToolbarButton label="Remove" danger onClick={onClick}>
      <CrossIcon size={ICON_SIZE} />
    </ToolbarButton>
  );
}

/**
 * The actions on the selected node, in a toolbar just above it: add a node
 * after it, its note (a pencil), the lane or the group it is in on a board that
 * has any (see `NodeContainerMenu`), its discussions (the badge's icon), and
 * remove it. Renaming is by double-click or Enter, so it has no button.
 */
export function NodeToolbar({
  rect,
  lanes,
  groups,
  container,
  onAddAfter,
  onNote,
  onMove,
  onDiscussions,
  onRemove,
  away,
}: {
  /** The node's rectangle, in flow coordinates. */
  rect: Rect;
  /** The board's lanes, in order. */
  lanes: readonly BoardLane[];
  /** The board's groups. */
  groups: readonly BoardGroup[];
  /** The lane or the group the node is in, or `null` when it is in neither. */
  container: Container | null;
  onAddAfter: () => void;
  onNote: () => void;
  /** Put the node in a lane or a group, or with `null` in neither. */
  onMove: (container: Container | null) => void;
  onDiscussions: () => void;
  onRemove: () => void;
  /** Whether it stays out of sight, wherever the pointer is. */
  away: boolean;
}) {
  return (
    <FloatingToolbar rect={rect} label="Node actions" testId="board-node-toolbar" away={away}>
      <ToolbarButton label="Add after" onClick={onAddAfter}>
        <PlusIcon size={ICON_SIZE} />
      </ToolbarButton>
      <ToolbarButton label="Note" onClick={onNote}>
        <PencilIcon size={ICON_SIZE} />
      </ToolbarButton>
      <NodeContainerMenu
        subject={rect}
        lanes={lanes}
        groups={groups}
        current={container}
        onChoose={onMove}
      />
      <DiscussionsButton onClick={onDiscussions} />
      <RemoveButton onClick={onRemove} />
    </FloatingToolbar>
  );
}

/**
 * The actions on the selected edge, in a toolbar just above its label (`at`
 * is the label's box), or above the middle of its route when it has none (`at`
 * is then that point, as an empty rectangle): its discussions, and remove it.
 * Labelling is by double-click or Enter, so it has no button.
 */
export function EdgeToolbar({
  at,
  onDiscussions,
  onRemove,
  away,
}: {
  at: Rect;
  onDiscussions: () => void;
  onRemove: () => void;
  /** Whether it stays out of sight, wherever the pointer is. */
  away: boolean;
}) {
  return (
    <FloatingToolbar rect={at} label="Arrow actions" testId="board-edge-toolbar" away={away}>
      <DiscussionsButton onClick={onDiscussions} />
      <RemoveButton onClick={onRemove} />
    </FloatingToolbar>
  );
}

/**
 * The actions on the selected lane, in a toolbar just above its name: move it
 * one place to the left or the right, the group it is in on a board that has any
 * (see `GroupMenu`), its discussions, and remove it. Renaming is by
 * double-click or Enter, so it has no button.
 */
export function LaneToolbar({
  rect,
  lane,
  groups,
  first,
  last,
  onMove,
  onGroup,
  onDiscussions,
  onRemove,
  away,
}: {
  /** The rectangle of the lane's name, in flow coordinates. */
  rect: Rect;
  lane: BoardLane;
  /** The board's groups. */
  groups: readonly BoardGroup[];
  /** Whether it is the first lane, which cannot move left. */
  first: boolean;
  /** Whether it is the last lane, which cannot move right. */
  last: boolean;
  onMove: (direction: 'left' | 'right') => void;
  /** Put the lane in a group, or with `null` in none. */
  onGroup: (group: string | null) => void;
  onDiscussions: () => void;
  onRemove: () => void;
  /** Whether it stays out of sight, wherever the pointer is. */
  away: boolean;
}) {
  return (
    <FloatingToolbar rect={rect} label="Lane actions" testId="board-lane-toolbar" away={away}>
      <ToolbarButton label="Move left" disabled={first} onClick={() => onMove('left')}>
        <ArrowLeftIcon size={ICON_SIZE} />
      </ToolbarButton>
      <ToolbarButton label="Move right" disabled={last} onClick={() => onMove('right')}>
        <ArrowRightIcon size={ICON_SIZE} />
      </ToolbarButton>
      <GroupMenu
        subject={rect}
        item={{ kind: 'lane', id: lane.id }}
        groups={groups}
        current={lane.group}
        onChoose={onGroup}
      />
      <DiscussionsButton onClick={onDiscussions} />
      <RemoveButton onClick={onRemove} />
    </FloatingToolbar>
  );
}

/**
 * The actions on the selected group, in a toolbar just above its name: add a
 * lane in it, the group it is in, when there is another it can be in (see
 * `GroupMenu`), its discussions, and remove it. Renaming is by double-click or
 * Enter, so it has no button.
 */
export function GroupToolbar({
  rect,
  group,
  groups,
  onAddLane,
  onGroup,
  onDiscussions,
  onRemove,
  away,
}: {
  /** The rectangle of the group's name, in flow coordinates. */
  rect: Rect;
  group: BoardGroup;
  /** The board's groups. */
  groups: readonly BoardGroup[];
  onAddLane: () => void;
  /** Put the group in another, or with `null` in none. */
  onGroup: (group: string | null) => void;
  onDiscussions: () => void;
  onRemove: () => void;
  /** Whether it stays out of sight, wherever the pointer is. */
  away: boolean;
}) {
  return (
    <FloatingToolbar rect={rect} label="Group actions" testId="board-group-toolbar" away={away}>
      <ToolbarButton label="Add a lane inside" onClick={onAddLane}>
        <AddLaneIcon size={ICON_SIZE} />
      </ToolbarButton>
      <GroupMenu
        subject={rect}
        item={{ kind: 'group', id: group.id }}
        groups={groups}
        current={group.group}
        onChoose={onGroup}
      />
      <DiscussionsButton onClick={onDiscussions} />
      <RemoveButton onClick={onRemove} />
    </FloatingToolbar>
  );
}

/** `value`, at least {@link PANE_MARGIN} and, when there is room, at most `max`. */
function clamp(value: number, max: number): number {
  return Math.max(PANE_MARGIN, max > PANE_MARGIN ? Math.min(value, max) : value);
}

/** The zoom below which a node in view is brought nearer to be read. */
const READABLE_ZOOM = 0.75;
/** How close to the pane's edge a node may be and still count as in view, px. */
const VIEW_MARGIN = 12;

/**
 * How far the view must move along one axis to bring the span from `start`
 * to `end` (screen px) within the pane's `size`, {@link VIEW_MARGIN} from its
 * edges: no more than that, and nothing when it is already within. A span
 * longer than the pane is brought to its start.
 */
export function nudge(start: number, end: number, size: number): number {
  if (start < VIEW_MARGIN || end - start > size - 2 * VIEW_MARGIN) {
    return VIEW_MARGIN - start;
  }
  return end > size - VIEW_MARGIN ? size - VIEW_MARGIN - end : 0;
}

/** How long a reveal's movement takes: within the zoom the view has, or to another, ms. */
const NUDGE_MS = 200;
const CENTRE_MS = 300;

/**
 * Bring `rect` into view whenever `target`, the node, edge, lane or group it
 * is the rectangle of, changes. At a readable zoom, one cut off by the pane's edge is moved
 * just within it, no further, so the drawing does not jump; one already
 * within the pane stays put. Below a readable zoom, it is centred and zoomed
 * in on, unless `keepZoom`. Either way it ends beside the columns of buttons at
 * the pane's left, not under them (see `buttonColumns`), and below the row at
 * its top (see `BOARD_TOP_ROOM`). `extra` widens and lengthens what must be in view (an
 * input opened under the node). Rendered inside React Flow. Waits while the
 * pane has no size yet.
 *
 * With `beside`, something that takes room from the pane opened with it (the
 * comment drawer): it also waits for the pane's new size, and brings the node
 * in again whenever the pane is resized later — the drawer grows as its
 * comments are read in — until the reader moves the drawing.
 */
export function RevealNode({
  target,
  rect,
  extra,
  beside = false,
  keepZoom = false,
}: {
  /** What is being revealed: a new value reveals again. */
  target: string | object;
  rect: Rect;
  extra: { width: number; height: number };
  beside?: boolean;
  keepZoom?: boolean;
}) {
  const flow = useReactFlow();
  const trackMove = useTrackMove();
  const marker = useRef<HTMLSpanElement>(null);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const latest = useRef({ flow, trackMove, rect, extra, keepZoom, paneWidth, paneHeight });
  useLayoutEffect(() => {
    latest.current = { flow, trackMove, rect, extra, keepZoom, paneWidth, paneHeight };
  });
  // Where the last reveal left the view, and when its movement ends.
  const left = useRef<{ view: Viewport; until: number } | null>(null);
  const sized = paneWidth > 0 && paneHeight > 0;

  const reveal = useCallback((from: Viewport, mayZoom: boolean) => {
    const { flow, trackMove, rect, extra, paneWidth, paneHeight } = latest.current;
    const { x, y, zoom } = from;
    const width = Math.max(rect.width, extra.width);
    const height = rect.height + extra.height;
    let view = from;
    let duration = NUDGE_MS;
    if (zoom >= READABLE_ZOOM || !mayZoom) {
      const dx = nudge(rect.x * zoom + x, (rect.x + width) * zoom + x, paneWidth);
      // Down the pane, what is in view starts under the row at its top.
      const dy = nudge(
        rect.y * zoom + y - BOARD_TOP_ROOM,
        (rect.y + height) * zoom + y - BOARD_TOP_ROOM,
        paneHeight - BOARD_TOP_ROOM,
      );
      if (dx !== 0 || dy !== 0) {
        view = { x: x + dx, y: y + dy, zoom };
      }
    } else {
      view = {
        x: paneWidth / 2 - (rect.x + width / 2),
        y: (paneHeight + BOARD_TOP_ROOM) / 2 - (rect.y + height / 2),
        zoom: 1,
      };
      duration = CENTRE_MS;
    }
    const seen = {
      x: rect.x * view.zoom + view.x,
      y: rect.y * view.zoom + view.y,
      width: width * view.zoom,
      height: height * view.zoom,
    };
    const columns = marker.current === null ? [] : buttonColumns(marker.current);
    const aside = leftClearOf(seen, columns, VIEW_MARGIN) - seen.x;
    if (aside > 0) {
      view = { ...view, x: view.x + aside };
    }
    if (view === from) {
      left.current ??= { view, until: 0 };
      return;
    }
    left.current = { view, until: performance.now() + duration };
    // Straight there: the default zooms out and in again on the way.
    void trackMove(flow.setViewport(view, { duration, interpolate: 'linear' }));
  }, []);

  useEffect(() => {
    left.current = null;
    if (!sized) {
      return undefined;
    }
    const first = () => {
      const { flow, keepZoom } = latest.current;
      reveal(flow.getViewport(), !keepZoom);
    };
    if (!beside) {
      first();
      return undefined;
    }
    // React Flow learns a new size from a resize observer, which reports
    // after the next frame's layout: the frame after that one has it. The
    // view counts as moving from now, while the reveal waits for it.
    let waited = () => {};
    void latest.current.trackMove(new Promise<void>((resolve) => (waited = resolve)));
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        first();
        waited();
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      waited();
    };
  }, [target, sized, beside, reveal]);

  useEffect(() => {
    const last = left.current;
    if (!beside || !sized || last === null) {
      return;
    }
    const now = latest.current.flow.getViewport();
    if (performance.now() < last.until || sameView(now, last.view)) {
      reveal(last.view, false);
    } else {
      // The reader has moved the drawing since; it is theirs from here on.
      left.current = null;
    }
  }, [beside, sized, paneWidth, paneHeight, reveal]);
  // Only there to find the columns of buttons from.
  return <span ref={marker} hidden />;
}

function sameView(a: Viewport, b: Viewport): boolean {
  return (
    Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.zoom - b.zoom) < 0.001
  );
}
