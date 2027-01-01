import { createContext, useCallback, useContext, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Whether the drawing's view is moving: from when the pane asks React Flow to
 * pan or zoom — a fit, a zoom step, a reveal — until every such move has ended
 * and the frame after it is drawn, so that the view the page shows is the one
 * the move left. The drawing shows it in {@link VIEW_MOVING_ATTRIBUTE}, for
 * what has to wait for the view to be at rest, as the end-to-end suite does
 * before it measures the drawing. A pan or a zoom the reader makes with the
 * pointer on the pane is React Flow's own and is not counted.
 *
 * A `TrackMove` is handed a move's promise (what React Flow's `fitView`,
 * `zoomTo` and `setViewport` return, which settles once the move has ended or
 * been cut short by another) and returns it.
 */
export type TrackMove = <T>(move: Promise<T>) => Promise<T>;

export const VIEW_MOVING_ATTRIBUTE = 'data-view-moving';

/** How the drawing's view moves are counted: by the drawing's {@link useViewMotion}. */
export const ViewMotionContext = createContext<TrackMove>((move) => move);

/** What counts a move of the drawing's view (see {@link TrackMove}). */
export function useTrackMove(): TrackMove {
  return useContext(ViewMotionContext);
}

/**
 * Count the moves handed to the returned {@link TrackMove} and show on
 * `element` whether any is under way. The attribute is written on the element
 * itself rather than rendered, so that every move of a wheel or a reveal does
 * not render the drawing again.
 */
export function useViewMotion(element: RefObject<HTMLElement | null>): TrackMove {
  const pending = useRef(0);
  const show = useCallback(() => {
    element.current?.setAttribute(VIEW_MOVING_ATTRIBUTE, String(pending.current > 0));
  }, [element]);
  useLayoutEffect(show, [show]);
  return useCallback(
    <T>(move: Promise<T>): Promise<T> => {
      pending.current += 1;
      show();
      const ended = () => {
        // React Flow settles the promise as it applies the move, before React
        // has drawn it: the next frame has it.
        requestAnimationFrame(() => {
          pending.current -= 1;
          show();
        });
      };
      move.then(ended, ended);
      return move;
    },
    [show],
  );
}
