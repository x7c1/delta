import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ThreadId } from '@delta/model';
import { useNavStore } from '../../store/navStore';
import { scheduleScrollAfterRender } from './timelineScroll';

/**
 * A jump from the transcript to one message, in its own thread or another:
 * the active thread switches to the message's thread with the jump recorded
 * as its target, so the pane lands on the message instead of the thread's
 * tail; once the message has rendered it is scrolled into view and ringed, as
 * a timeline jump does. The recorded target is cleared two frames after the
 * scroll, so the landing's own scroll events cannot re-arm stick-to-bottom but
 * a later scroll of the person's does.
 *
 * Kept by the pane rather than by what offers the jump, because the jump
 * usually takes that offer off the screen (it belongs to the thread left
 * behind), and the scroll still has to land after it is gone. A newer jump,
 * or the pane unmounting, cancels one still waiting for its message.
 */
export function useMessageJump(
  bodyRef: RefObject<HTMLElement | null>,
): (threadId: ThreadId, uuid: string) => void {
  const setActiveThreadWithJumpTarget = useNavStore(
    (state) => state.setActiveThreadWithJumpTarget,
  );
  const clearActiveThreadJumpTarget = useNavStore(
    (state) => state.clearActiveThreadJumpTarget,
  );
  const cancelRef = useRef<(() => void) | null>(null);
  const clearRafRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      cancelRef.current?.();
      if (clearRafRef.current !== null) {
        window.cancelAnimationFrame(clearRafRef.current);
      }
    },
    [],
  );

  const clearAfterLanding = useCallback(
    (uuid: string) => {
      const clear = () => clearActiveThreadJumpTarget(uuid);
      if (typeof window.requestAnimationFrame !== 'function') {
        clear();
        return;
      }
      if (clearRafRef.current !== null) {
        window.cancelAnimationFrame(clearRafRef.current);
      }
      clearRafRef.current = window.requestAnimationFrame(() => {
        clearRafRef.current = window.requestAnimationFrame(() => {
          clearRafRef.current = null;
          clear();
        });
      });
    },
    [clearActiveThreadJumpTarget],
  );

  return useCallback(
    (threadId: ThreadId, uuid: string) => {
      cancelRef.current?.();
      setActiveThreadWithJumpTarget(threadId, uuid);
      cancelRef.current = scheduleScrollAfterRender(
        bodyRef.current,
        uuid,
        undefined,
        () => clearAfterLanding(uuid),
      );
    },
    [bodyRef, setActiveThreadWithJumpTarget, clearAfterLanding],
  );
}
