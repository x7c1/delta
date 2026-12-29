import { useEffect, useState, type RefObject } from 'react';

/**
 * How long the toolbar stays once the pointer has left it and what it acts on, ms:
 * long enough to reach it, also when an action (Move right, say) has just moved it
 * away from under the pointer.
 */
export const TOOLBAR_LINGER_MS = 750;

/** What keeps the toolbar shown while the pointer is on it. */
const KEEPS_SHOWN = ':is([data-selected], .delta-board-toolbar):hover';

/**
 * Whether the toolbar `ref` is on is to get out of the way: the pointer has been off
 * both it and the selected item, its comment badge included, for {@link TOOLBAR_LINGER_MS}. Pointing at the
 * item again brings it back. After a tap, an item stays hovered until another is
 * tapped, so on a touch screen the toolbar stays.
 *
 * What is under the pointer is asked of the browser rather than followed, since
 * the pointer is usually on the item before the click that brings the toolbar.
 */
export function useIdleToolbar(ref: RefObject<HTMLElement | null>): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const drawing = ref.current?.closest<HTMLElement>('.delta-board');
    if (!drawing) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pointedAt = () => drawing.querySelector(KEEPS_SHOWN) !== null;
    const check = () => {
      if (pointedAt()) {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        setIdle(false);
      } else {
        timer ??= setTimeout(() => {
          timer = null;
          setIdle(!pointedAt());
        }, TOOLBAR_LINGER_MS);
      }
    };
    check();
    drawing.addEventListener('pointerover', check);
    drawing.addEventListener('pointerleave', check);
    return () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      drawing.removeEventListener('pointerover', check);
      drawing.removeEventListener('pointerleave', check);
    };
  }, [ref]);
  return idle;
}
