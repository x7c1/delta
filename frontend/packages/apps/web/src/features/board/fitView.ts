import { getViewportForBounds, type FitViewOptions, type Viewport } from '@xyflow/react';
import type { Rect } from './layout';

/**
 * How far down the pane the row floating at its top reaches, px: the board
 * tabs and the close button, 38px tall, and the inset above them
 * (`--delta-overlay-inset`).
 */
export const BOARD_TOP_ROOM = 50;

/**
 * How the whole drawing is brought into view, by the first view and by the fit
 * control: shrunk as far as it needs, but never enlarged past its own size, so
 * a board of a few nodes is not blown up to fill the pane. Zooming in further
 * is left to the reader. The margin is a share of the pane on each side; React
 * Flow takes a bare number as pixels. At the top it is what keeps the drawing
 * clear of the row floating there.
 */
export const FIT_VIEW = {
  padding: { top: `${BOARD_TOP_ROOM + 16}px`, x: '5%', bottom: '5%' },
  maxZoom: 1,
} as const satisfies FitViewOptions;

/**
 * The view that brings the whole drawing, `bounds`, into a pane of `width` by
 * `height` as {@link FIT_VIEW} says: the view React Flow's fit gives the
 * drawing's bounds node.
 */
export function fittedView(bounds: Rect, width: number, height: number, minZoom: number): Viewport {
  return getViewportForBounds(bounds, width, height, minZoom, FIT_VIEW.maxZoom, FIT_VIEW.padding);
}
