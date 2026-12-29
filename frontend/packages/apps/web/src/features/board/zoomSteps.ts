/**
 * The board zooms in steps, so that the reader lands on a round zoom without
 * aiming for it: every 10 per cent, and every 5 below 50, where 10 would be a
 * large change.
 */

/** From this many per cent on, a step is {@link STEP} rather than {@link SMALL_STEP}. */
const SMALL_BELOW = 50;
const STEP = 10;
const SMALL_STEP = 5;

/** The zoom one step in or out of `zoom`: the next round one, also from one that is not (a fitted board's). */
export function stepZoom(zoom: number, direction: 'in' | 'out'): number {
  // Rounded, so that 1.1 (110.00000000000001 per cent) is not taken as past 110.
  const percent = Math.round(zoom * 1e4) / 100;
  if (direction === 'in') {
    const step = percent < SMALL_BELOW ? SMALL_STEP : STEP;
    return ((Math.floor(percent / step) + 1) * step) / 100;
  }
  const step = percent <= SMALL_BELOW ? SMALL_STEP : STEP;
  return ((Math.ceil(percent / step) - 1) * step) / 100;
}

/** A wheel event that scrolls this much by itself is a notch of a mouse's wheel, px. */
const NOTCH = 50;
/** What the small events of a trackpad or a fine wheel add up to for one step, px. */
const SCROLL_PER_STEP = 100;
/** The events of one scroll are no further apart than this, ms. */
const SCROLL_GAP_MS = 250;
/** Pixels in a line, and in a pinch's unit, which browsers report as a wheel with Ctrl. */
const PX_PER_LINE = 25;
const PX_PER_PINCH = 10;

/** What of a `WheelEvent` the steps are told from. */
export type Wheel = Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey' | 'timeStamp'>;

/**
 * Tells which way each wheel event of a drawing steps its zoom, if it does. A
 * notch of a mouse's wheel is one step, however far it scrolls; smaller events
 * are added up until they make one, and what is left is dropped when the
 * scroll ends or turns round.
 */
export function wheelSteps(): (wheel: Wheel) => 'in' | 'out' | null {
  let scrolled = 0;
  let last = -Infinity;
  return ({ deltaY, deltaMode, ctrlKey, timeStamp }) => {
    const px = deltaY * (deltaMode === 1 ? PX_PER_LINE : ctrlKey ? PX_PER_PINCH : 1);
    if (timeStamp - last > SCROLL_GAP_MS || px * scrolled < 0) {
      scrolled = 0;
    }
    last = timeStamp;
    scrolled += px;
    if (Math.abs(px) < NOTCH && Math.abs(scrolled) < SCROLL_PER_STEP) {
      return null;
    }
    scrolled = 0;
    return px < 0 ? 'in' : 'out';
  };
}
