import type { Rect } from './layout';

/**
 * The columns of buttons floating over the drawing's left edge: its editing
 * tools (see `DrawingTools`) and its zoom (see `ZoomControls`). They cover
 * whatever is under them, so what must be seen is kept out of their way.
 */

/** Where each column is in the React Flow pane around `element`, in screen px. */
export function buttonColumns(element: Element): Rect[] {
  const pane = element.closest('.react-flow');
  return [
    ...(pane?.querySelectorAll<HTMLElement>('.delta-board-tools, .delta-board-zoom') ?? []),
  ].map((column) => ({
    x: column.offsetLeft,
    y: column.offsetTop,
    width: column.offsetWidth,
    height: column.offsetHeight,
  }));
}

/**
 * The left edge `rect` needs to be `gap` clear of every one of `columns`: its
 * own, unless it lies under one or closer than that, and then to that column's
 * right. Without a size, as before it is drawn, a column covers nothing.
 */
export function leftClearOf(rect: Rect, columns: readonly Rect[], gap: number): number {
  return Math.max(
    rect.x,
    ...columns
      .filter(
        (column) =>
          column.width > 0 &&
          rect.x < column.x + column.width + gap &&
          rect.x + rect.width > column.x - gap &&
          rect.y < column.y + column.height + gap &&
          rect.y + rect.height > column.y - gap,
      )
      .map((column) => column.x + column.width + gap),
  );
}
