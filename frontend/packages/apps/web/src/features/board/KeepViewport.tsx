import { useEffect, useRef } from 'react';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import { FIT_VIEW } from './fitView';
import type { BoardViewport } from './keptViews';
import type { Rect } from './layout';
import { useTrackMove } from './viewMotion';

/**
 * Tells `onChange` where the drawing is panned and zoomed to, from the first
 * view on. When that first view was `restored` from an earlier visit and shows
 * no part of the drawing (`bounds`) — the board changed since, or the pane was
 * larger — the drawing is fitted instead. Rendered inside React Flow, once it
 * is ready.
 */
export function KeepViewport({
  restored,
  bounds,
  onChange,
}: {
  restored: boolean;
  bounds: Rect;
  onChange: (viewport: BoardViewport) => void;
}) {
  const flow = useReactFlow();
  const trackMove = useTrackMove();
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const paneWidth = useViewportStore((state) => state.width);
  const paneHeight = useViewportStore((state) => state.height);
  const sized = paneWidth > 0 && paneHeight > 0;
  const checked = useRef(!restored);
  useEffect(() => {
    if (!sized) {
      return;
    }
    if (!checked.current) {
      checked.current = true;
      const inView =
        bounds.x * zoom + x < paneWidth &&
        (bounds.x + bounds.width) * zoom + x > 0 &&
        bounds.y * zoom + y < paneHeight &&
        (bounds.y + bounds.height) * zoom + y > 0;
      if (!inView) {
        void trackMove(flow.fitView(FIT_VIEW));
        return;
      }
    }
    onChange({ x, y, zoom });
  }, [sized, x, y, zoom, bounds, paneWidth, paneHeight, flow, trackMove, onChange]);
  return null;
}
