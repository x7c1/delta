import { useEffect, useRef } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useTrackMove } from './viewMotion';
import { stepZoom, wheelSteps } from './zoomSteps';

/**
 * Zooms the drawing in steps by the wheel and by a pinch on a trackpad, about
 * the pointer, in place of React Flow's own smooth zoom: it takes the wheel
 * before React Flow does. A field being edited keeps its wheel (`nowheel`, see
 * `InlineText`). Rendered inside React Flow, whose zoom goes from `minZoom` to
 * `maxZoom`.
 */
export function WheelZoom({ minZoom, maxZoom }: { minZoom: number; maxZoom: number }) {
  const flow = useReactFlow();
  const trackMove = useTrackMove();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>('.react-flow');
    if (!root) {
      return undefined;
    }
    const stepOf = wheelSteps();
    const onWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        target.closest('.react-flow__renderer') === null ||
        target.closest('.nowheel') !== null
      ) {
        return;
      }
      // Neither scrolls the page nor zooms it (a pinch).
      event.preventDefault();
      event.stopPropagation();
      const step = stepOf(event);
      if (step === null) {
        return;
      }
      const { x, y, zoom } = flow.getViewport();
      const next = Math.min(maxZoom, Math.max(minZoom, stepZoom(zoom, step)));
      if (next === zoom) {
        return;
      }
      const pane = root.getBoundingClientRect();
      const at = { x: event.clientX - pane.left, y: event.clientY - pane.top };
      // What is under the pointer stays under it.
      void trackMove(
        flow.setViewport({
          x: at.x - ((at.x - x) * next) / zoom,
          y: at.y - ((at.y - y) * next) / zoom,
          zoom: next,
        }),
      );
    };
    root.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => root.removeEventListener('wheel', onWheel, { capture: true });
  }, [flow, trackMove, minZoom, maxZoom]);
  // Only there to find React Flow's element from.
  return <span ref={ref} hidden />;
}
