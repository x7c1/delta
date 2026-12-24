import { cn } from './cn';

export interface MeterProps {
  /**
   * The fill level as a percentage. Clamped to 0–100, so an out-of-range value
   * (a negative, or above 100) never overflows the track.
   */
  value: number;
  /**
   * Tailwind classes for the fill bar — its colour, primarily. A generic hook
   * for callers that want a non-default accent; purely cosmetic and carries no
   * threshold semantics.
   */
  fillClassName?: string;
  /** Tailwind classes for the track (the unfilled groove). */
  trackClassName?: string;
  /** Extra classes for the outer wrapper (sizing, layout). */
  className?: string;
  /**
   * Accessible name for the meter, since the numeric label is a caller-supplied
   * sibling rather than part of this element. Also shown as the native tooltip.
   */
  title?: string;
  /**
   * Accessible name WITHOUT the native tooltip, for a caller that draws its own
   * tooltip and would otherwise show two. Takes precedence over `title` as the
   * accessible name.
   */
  label?: string;
  /**
   * The readout announced to assistive technology (`aria-valuetext`). Pass the
   * exact text rendered beside the bar (e.g. `43%` for a value of 42.7), so a
   * screen reader announces what a sighted user reads rather than the raw
   * `aria-valuenow`. Taken from the caller, which owns the readout's rounding
   * and clamping (they differ between callers), so the announcement cannot
   * drift from the screen. When omitted, `aria-valuenow` is announced.
   */
  valueText?: string;
  /**
   * Which way the bar runs. A vertical bar takes its height from its container
   * and fills from the bottom up. Defaults to `horizontal`.
   */
  orientation?: 'horizontal' | 'vertical';
}

/** Clamp a percentage into the inclusive 0–100 range. */
function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

/**
 * A progress/usage bar: a track with slightly rounded corners and a fill, cut
 * straight at its end so that the level reads exactly, whose length is
 * {@link MeterProps.value} percent of it, horizontal unless
 * {@link MeterProps.orientation} says otherwise. A real DOM bar (not a
 * text/unicode one), so it scales and themes cleanly. Exposes `role="meter"` with
 * `aria-valuenow`/`min`/`max` reporting the clamped value, plus the caller's
 * {@link MeterProps.valueText} as `aria-valuetext`. The numeric label is
 * the caller's concern — render it as a sibling, not baked in here — so the same
 * primitive serves both the footer rate-limit rows and the composer rail's
 * context-usage meter.
 */
export function Meter({
  value,
  // A neutral "filled" indicator that follows the foreground ramp, a shade
  // lighter than the readout beside it so that the figure leads.
  fillClassName = 'bg-fg-muted/75',
  trackClassName = 'bg-surface-sunken',
  className,
  title,
  label,
  valueText,
  orientation = 'horizontal',
}: MeterProps) {
  const vertical = orientation === 'vertical';
  const clamped = clampPercentage(value);
  return (
    <div
      role="meter"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={valueText}
      aria-label={label ?? title}
      title={title}
      className={cn(
        'overflow-hidden rounded-[3px]',
        vertical ? 'flex h-full w-2 flex-col justify-end' : 'h-2 w-full',
        trackClassName,
        className,
      )}
    >
      <div
        className={cn(vertical ? 'w-full' : 'h-full', fillClassName)}
        style={vertical ? { height: `${clamped}%` } : { width: `${clamped}%` }}
      />
    </div>
  );
}
