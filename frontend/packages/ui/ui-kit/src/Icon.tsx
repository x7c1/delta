import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * How thick an icon's lines are at each size an icon may have, both in px (at
 * the default root font size): the app's icons come in these sizes and
 * thicknesses only. A small icon has a finer line, so that its shape stays
 * open, and so has the largest, which looks bolder than the others in the same
 * line; without this table the thickness would follow the size, and the same
 * glyph would look bolder in one place than in another.
 */
const LINE_WIDTHS = {
  12: 1.25,
  14: 1.25,
  16: 1.25,
  20: 1.5,
  24: 1.5,
  30: 1.25,
} as const;

/** The side of an icon, px. */
export type IconSize = keyof typeof LINE_WIDTHS;

/** What every icon takes. */
export interface IconProps {
  size: IconSize;
  /** For its colour and place; its size and line are not to be set here. */
  className?: string;
}

/** The side of the square an icon's shapes are drawn in. */
const VIEW = 24;

/**
 * The frame of every icon: an inline SVG `size` px wide and high, stroked in
 * the text colour. `children` are its shapes, on a 24 by 24 square; a filled
 * one sets `fill="currentColor"` and `stroke="none"` itself. Decorative
 * (`aria-hidden`), so what it sits in needs an accessible name of its own.
 * `name` tells it apart in the page (`data-icon`).
 */
export function Icon({
  size,
  name,
  className,
  children,
}: IconProps & { name: string; children: ReactNode }) {
  const side = `${size / 16}rem`;
  return (
    <svg
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={(LINE_WIDTHS[size] * VIEW) / size}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon={name}
      className={cn('shrink-0', className)}
      style={{ width: side, height: side }}
    >
      {children}
    </svg>
  );
}
