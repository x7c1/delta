import { Icon, type IconProps } from '@delta/ui-kit';

/**
 * Glyph for the collapsed "Thread" toggle button: a stylised activity / signal
 * trace (a polyline of small peaks) so the button reads as a timeline at a
 * glance. Decorative — always `aria-hidden`, so the button's accessible name
 * stays its "Thread" label.
 */
export function ThreadTimelineIcon(props: IconProps) {
  return (
    <Icon {...props} name="thread-timeline">
      <path d="M3 12h3l3-7 4 14 3-7h5" />
    </Icon>
  );
}

/**
 * Glyph for the jump-to-start button: a Lucide-style skip-back icon — a
 * left-pointing triangle with a short vertical bar pinned to the left edge,
 * so the shape reads as "rewind to the start". Always `aria-hidden`, because
 * the button carries its own accessible label.
 */
export function SkipBackIcon(props: IconProps) {
  return (
    <Icon {...props} name="skip-back">
      <polygon points="19,20 9,12 19,4" />
      <line x1="5" y1="19" x2="5" y2="5" />
    </Icon>
  );
}

/**
 * Glyph for the jump-to-end button: the mirror of {@link SkipBackIcon} — a
 * right-pointing triangle with a short vertical bar pinned to the right
 * edge, reading as "skip to the end".
 */
export function SkipForwardIcon(props: IconProps) {
  return (
    <Icon {...props} name="skip-forward">
      <polygon points="5,4 15,12 5,20" />
      <line x1="19" y1="5" x2="19" y2="19" />
    </Icon>
  );
}
