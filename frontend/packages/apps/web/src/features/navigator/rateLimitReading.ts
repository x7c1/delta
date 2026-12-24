import type { RateLimitWindow } from '@delta/wire-gen';
import {
  computeBudgetLinePercentage,
  formatObservedAt,
  formatResetCountdown,
} from './rateLimitReset';
import {
  UNKNOWN_WINDOW_LABEL,
  windowBucketCount,
  windowLabel,
} from './rateLimitWindow';

/** One rate-limit window as its meters show it, in the footer and the rail. */
export interface RateLimitReading {
  /** The window's length (`5h`, `7d`), or a stand-in when it is not reported. */
  label: string;
  /** Unclamped; an unreported percentage reads as 0. */
  percentage: number;
  /**
   * The percentage as text. Unclamped, unlike the bar: an over-limit window
   * reads e.g. `104%`. The meter announces this same text so a screen reader
   * matches the screen.
   */
  readout: string;
  /** The time left until the reset, or `null` when it is not reported. */
  reset: string | null;
  /**
   * Where the budget line sits, as a distance from the reset edge in percent.
   * It paces spending across the window, so it needs BOTH the reset instant
   * and the window's length; without either it is `null`, rather than drawn
   * against a guessed duration.
   */
  budgetLinePercentage: number | null;
  /** The tooltip, which is where a restored reading's age is reachable. */
  title: string;
}

/**
 * Read a window for display. Both the label and the pacing come from the
 * window's own duration, so a provider Delta has never rendered before needs no
 * code here. `restoredObservedAt` is when a restored, still unconfirmed reading
 * was taken, or `null` for a live one.
 */
export function rateLimitReading(
  rateWindow: RateLimitWindow,
  restoredObservedAt: number | null,
): RateLimitReading {
  const { duration_seconds: duration, resets_at: resetsAt } = rateWindow;
  const label = windowLabel(duration) ?? UNKNOWN_WINDOW_LABEL;
  const percentage = rateWindow.used_percentage ?? 0;
  const readout = `${Math.round(percentage)}%`;
  const used = `${label} rate limit: ${readout} used`;
  return {
    label,
    percentage,
    readout,
    reset: resetsAt !== null ? formatResetCountdown(resetsAt) : null,
    budgetLinePercentage:
      resetsAt !== null && duration !== null
        ? computeBudgetLinePercentage(resetsAt, duration, windowBucketCount(duration))
        : null,
    title:
      restoredObservedAt !== null
        ? `${used} — last observed ${formatObservedAt(restoredObservedAt)}`
        : used,
  };
}

/**
 * What names a window within its provider's group: its label, or its position
 * when the provider did not report a length. The position is stable because the
 * provider sends the windows in a stable order.
 */
export function rateLimitRowId(rateWindow: RateLimitWindow, index: number): string {
  return windowLabel(rateWindow.duration_seconds) ?? `w${index + 1}`;
}
