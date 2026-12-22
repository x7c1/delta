import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useReactFlow, useViewportStore, type Viewport } from '@xyflow/react';
import { CrossIcon, PencilIcon, PlusIcon, ThreadIcon } from './BoardIcons';
import type { Rect } from './layout';

/** The toolbar's distance from what it acts on, and the least from the pane's edge, px. */
const TOOLBAR_GAP = 8;
const PANE_MARGIN = 6;

const BUTTON = 'rounded-sm p-1 hover:bg-surface-elevated-hover';
const DANGER_BUTTON = `${BUTTON} text-danger hover:bg-danger/10`;

/**
 * A small toolbar just above `rect` — below it when there is no room above —
 * centred on it, in screen pixels (it does not scale with the zoom) and never
 * outside the pane. Rendered inside React Flow, whose viewport it follows.
 */
function FloatingToolbar({
  rect,
  label,
  testId,
  children,
}: {
  /** What the toolbar acts on, in flow coordinates. */
  rect: Rect;
  /** The toolbar's accessible name. */
  label: string;
  testId: string;
  children: ReactNode;
}) {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    );
  });

  const top = rect.y * zoom + y;
  const bottom = (rect.y + rect.height) * zoom + y;
  const above = top - TOOLBAR_GAP - size.height >= PANE_MARGIN;
  const left = clamp(
    (rect.x + rect.width / 2) * zoom + x - size.width / 2,
    paneWidth - PANE_MARGIN - size.width,
  );
  const placedTop = clamp(
    above ? top - TOOLBAR_GAP - size.height : bottom + TOOLBAR_GAP,
    paneHeight - PANE_MARGIN - size.height,
  );

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      data-testid={testId}
      data-placement={above ? 'above' : 'below'}
      className="delta-board-toolbar absolute flex gap-0.5 whitespace-nowrap rounded-md border border-border-strong bg-surface p-0.5 text-body text-fg shadow-md"
      style={{ left, top: placedTop }}
    >
      {children}
    </div>
  );
}

/** One action of a toolbar: an icon, or a short word, named by `label`. */
function ToolbarButton({
  label,
  danger = false,
  onClick,
  children,
}: {
  /** Its accessible name and tooltip; also its text when it has no icon. */
  label: string;
  danger?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={children === undefined ? undefined : label}
      title={label}
      className={`inline-flex items-center justify-center ${danger ? DANGER_BUTTON : BUTTON}`}
      onClick={onClick}
    >
      {children ?? label}
    </button>
  );
}

/** An icon of a toolbar, 20px: a little smaller than a comment badge. */
const ICON = 'h-5 w-5';

/** The thread button: opens the comment drawer on the node or edge. */
function ThreadsButton({ onClick }: { onClick: () => void }) {
  return (
    <ToolbarButton label="Threads" onClick={onClick}>
      <ThreadIcon className={ICON} />
    </ToolbarButton>
  );
}

/** The remove button, a cross in the danger colour. */
function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <ToolbarButton label="Remove" danger onClick={onClick}>
      <CrossIcon className={ICON} />
    </ToolbarButton>
  );
}

/**
 * The actions on the selected node, in a toolbar just above it: add a node
 * after it, its note (a pencil), its threads (the badge's icon), and remove it. Renaming
 * is by double-click or Enter, so it has no button.
 */
export function NodeToolbar({
  rect,
  onAddAfter,
  onNote,
  onThreads,
  onRemove,
}: {
  /** The node's rectangle, in flow coordinates. */
  rect: Rect;
  onAddAfter: () => void;
  onNote: () => void;
  onThreads: () => void;
  onRemove: () => void;
}) {
  return (
    <FloatingToolbar rect={rect} label="Node actions" testId="board-node-toolbar">
      <ToolbarButton label="Add after" onClick={onAddAfter}>
        <PlusIcon className={ICON} />
      </ToolbarButton>
      <ToolbarButton label="Note" onClick={onNote}>
        <PencilIcon className={ICON} />
      </ToolbarButton>
      <ThreadsButton onClick={onThreads} />
      <RemoveButton onClick={onRemove} />
    </FloatingToolbar>
  );
}

/**
 * The actions on the selected edge, in a toolbar just above its label (`at`
 * is the label's box), or above the middle of its route when it has none (`at`
 * is then that point, as an empty rectangle): its threads, and remove it.
 * Labelling is by double-click or Enter, so it has no button.
 */
export function EdgeToolbar({
  at,
  onThreads,
  onRemove,
}: {
  at: Rect;
  onThreads: () => void;
  onRemove: () => void;
}) {
  return (
    <FloatingToolbar rect={at} label="Arrow actions" testId="board-edge-toolbar">
      <ThreadsButton onClick={onThreads} />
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
 * Bring `rect` into view whenever `target` changes to a node it is the
 * rectangle of. At a readable zoom, a node cut off by the pane's edge is moved
 * just within it, no further, so the drawing does not jump; one already
 * within the pane stays put. Below a readable zoom, it is centred at one,
 * unless `keepZoom`. `extra` widens and lengthens what must be in view (an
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
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const latest = useRef({ flow, rect, extra, keepZoom, paneWidth, paneHeight });
  useLayoutEffect(() => {
    latest.current = { flow, rect, extra, keepZoom, paneWidth, paneHeight };
  });
  // Where the last reveal left the view, and when its movement ends.
  const left = useRef<{ view: Viewport; until: number } | null>(null);
  const sized = paneWidth > 0 && paneHeight > 0;

  const reveal = useCallback((from: Viewport, mayZoom: boolean) => {
    const { flow, rect, extra, paneWidth, paneHeight } = latest.current;
    const { x, y, zoom } = from;
    const width = Math.max(rect.width, extra.width);
    const height = rect.height + extra.height;
    let view = from;
    let duration = NUDGE_MS;
    if (zoom >= READABLE_ZOOM || !mayZoom) {
      const dx = nudge(rect.x * zoom + x, (rect.x + width) * zoom + x, paneWidth);
      const dy = nudge(rect.y * zoom + y, (rect.y + height) * zoom + y, paneHeight);
      if (dx !== 0 || dy !== 0) {
        view = { x: x + dx, y: y + dy, zoom };
      }
    } else {
      view = {
        x: paneWidth / 2 - (rect.x + width / 2),
        y: paneHeight / 2 - (rect.y + height / 2),
        zoom: 1,
      };
      duration = CENTRE_MS;
    }
    if (view === from) {
      left.current ??= { view, until: 0 };
      return;
    }
    left.current = { view, until: performance.now() + duration };
    // Straight there: the default zooms out and in again on the way.
    void flow.setViewport(view, { duration, interpolate: 'linear' });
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
    // after the next frame's layout: the frame after that one has it.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(first);
    });
    return () => cancelAnimationFrame(frame);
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
  return null;
}

function sameView(a: Viewport, b: Viewport): boolean {
  return (
    Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.zoom - b.zoom) < 0.001
  );
}
