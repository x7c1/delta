import { useLayoutEffect, useRef } from 'react';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import { fittedView } from './fitView';
import type { Rect } from './layout';
import { useTrackMove } from './viewMotion';

/**
 * Fits the whole drawing, `bounds`, into the pane as the first view once the
 * pane has a size, then tells `onPlaced`. The fit is worked out from the
 * layout's bounds rather than asked of React Flow, whose own fit waits for its
 * nodes to be measured and gives no reliable word of when it has run. A
 * drawing with no bounds, or a pane with no box (as in jsdom, which lays
 * nothing out), has no view to fit. Rendered inside React Flow, once it is
 * ready, when no view was kept from an earlier visit.
 */
export function FirstView({
  bounds,
  minZoom,
  onPlaced,
}: {
  bounds: Rect | null;
  minZoom: number;
  onPlaced: () => void;
}) {
  const flow = useReactFlow();
  const trackMove = useTrackMove();
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const marker = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (placed.current) {
      return;
    }
    const pane = marker.current?.closest('.react-flow');
    if (bounds === null || (pane !== null && pane !== undefined && pane.clientWidth === 0)) {
      placed.current = true;
      onPlaced();
      return;
    }
    if (paneWidth <= 0 || paneHeight <= 0) {
      return;
    }
    placed.current = true;
    void trackMove(flow.setViewport(fittedView(bounds, paneWidth, paneHeight, minZoom))).then(onPlaced);
  }, [bounds, paneWidth, paneHeight, minZoom, flow, trackMove, onPlaced]);
  // Only there to find React Flow's element from.
  return <span ref={marker} hidden />;
}
