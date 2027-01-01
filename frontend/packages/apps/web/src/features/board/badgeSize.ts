/** How large a comment badge is drawn, and how far an edge's reaches past its label. */

/** The badge's side, in screen px: it keeps this size at every zoom. */
export const BADGE_SIZE = 24;

/**
 * How far an edge's comment badge reaches over its label's box, in screen px
 * like the badge itself: just enough to read as the label's.
 */
export const COMMENT_BADGE_OVERLAP = 7;

/**
 * How far above the top of an edge's label the middle of its comment badge
 * sits (below its bottom, when the badge goes there), in screen px like the
 * badge itself.
 */
export const COMMENT_BADGE_RISE = 4;

/**
 * How far an edge's comment badge reaches out past the side of its label's
 * box, in screen px like the badge itself; at 100 % zoom, in px of the
 * drawing. The layout keeps labels side by side apart by this and more (see
 * `LABEL_SIDE_BY_SIDE` in `labelPlaces.ts`), so that a badge never covers the
 * label beside its own.
 */
export const COMMENT_BADGE_REACH = BADGE_SIZE - COMMENT_BADGE_OVERLAP;

/**
 * How far an edge's comment badge reaches out above the top of its label's
 * box (or below its bottom), in screen px like the badge itself. Labels side by
 * side are kept {@link COMMENT_BADGE_REACH} and more apart also when one is
 * above the other by less than this (see `areTooClose` in `labelPlaces.ts`).
 */
export const COMMENT_BADGE_ABOVE = BADGE_SIZE / 2 + COMMENT_BADGE_RISE;
