import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';

/** Which ends of a row that scrolls sideways have more of it out of view. */
export interface HiddenEnds {
  left: boolean;
  right: boolean;
}

/**
 * Which ends of the scrolling `row` hide some of its content. Kept as the row
 * is scrolled and resized, and worked out again on every render, which is what
 * changes its content.
 */
export function useHiddenEnds(row: RefObject<HTMLElement | null>): HiddenEnds {
  const [hidden, setHidden] = useState<HiddenEnds>({ left: false, right: false });
  const measure = useCallback(() => {
    const element = row.current;
    if (element === null) {
      return;
    }
    // A fractional width leaves the last position short of the end by under 1px.
    const left = element.scrollLeft >= 1;
    const right = element.scrollWidth - element.clientWidth - element.scrollLeft >= 1;
    setHidden((current) =>
      current.left === left && current.right === right ? current : { left, right },
    );
  }, [row]);
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) {
      return;
    }
    element.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [row, measure]);
  return hidden;
}
