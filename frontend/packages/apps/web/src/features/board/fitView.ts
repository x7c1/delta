import type { FitViewOptions } from '@xyflow/react';

/**
 * How the whole drawing is brought into view, by the first view and by the fit
 * control: shrunk as far as it needs, but never enlarged past its own size, so
 * a board of a few nodes is not blown up to fill the pane. Zooming in further
 * is left to the reader.
 */
export const FIT_VIEW: FitViewOptions = { padding: 0.1, maxZoom: 1 };
