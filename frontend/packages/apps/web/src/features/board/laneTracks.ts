/**
 * Keeping parallel lines apart: the lines that run side by side in a gap
 * between rows or in a gutter between lanes each take a track, and the lines
 * that run down one lane each take a place across it.
 */

/** A line that needs a track: from `lo` to `hi` along the tracks. */
export interface TrackLine {
  lo: number;
  hi: number;
  /**
   * Where the line turns off the tracks: how far along them, and whether
   * towards the first track or away from it.
   */
  turns: readonly { at: number; towards: 'first' | 'last' }[];
}

/**
 * The track of each of `lines`, from 0. Two lines less than `clearance` apart
 * along the tracks never share one. Of two such lines, the one goes first that
 * makes fewer crossings of the two; each line is weighed once against each
 * other, so the order is good rather than the best there is.
 */
export function assignTracks<T extends TrackLine>(
  lines: readonly T[],
  clearance: number,
): Map<T, number> {
  const beside = (a: T, b: T) => a.lo < b.hi + clearance && b.lo < a.hi + clearance;
  // How much more a line crosses the others when it goes before them all.
  const costs = new Map(
    lines.map((line) => [
      line,
      lines
        .filter((other) => other !== line)
        .reduce((sum, other) => sum + crossings(line, other) - crossings(other, line), 0),
    ]),
  );
  const cost = (line: T) => costs.get(line) ?? 0;
  const tracks = new Map<T, number>();
  for (const line of [...lines].sort((a, b) => cost(a) - cost(b) || a.lo - b.lo)) {
    const taken = [...tracks].filter(([other]) => beside(line, other));
    tracks.set(line, Math.max(-1, ...taken.map(([, track]) => track)) + 1);
  }
  return tracks;
}

/** How often two lines cross when `first` goes before `second`. */
function crossings(first: TrackLine, second: TrackLine): number {
  const over = (line: TrackLine, other: TrackLine, towards: 'first' | 'last') =>
    line.turns.filter(
      (turn) => turn.towards === towards && turn.at > other.lo && turn.at < other.hi,
    ).length;
  return over(second, first, 'first') + over(first, second, 'last');
}

/** How far apart two lines down one lane are kept, px, and the least it may be. */
const LINE_GAP = 8;
const LEAST_LINE_GAP = 0.5;

/**
 * The place nearest `desired` within `min` and `max` that keeps clear of every
 * place `taken`: by {@link LINE_GAP}, or as near to it as there is room for.
 */
export function freePlace(
  desired: number,
  { min, max }: { min: number; max: number },
  taken: readonly number[],
): number {
  const start = Math.min(max, Math.max(min, desired));
  for (let gap = LINE_GAP; gap >= LEAST_LINE_GAP; gap /= 2) {
    const free = [start, ...taken.flatMap((place) => [place - gap, place + gap])]
      .filter((place) => place >= min && place <= max)
      .filter((place) => taken.every((other) => Math.abs(other - place) > gap - 1e-6))
      .sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b);
    if (free.length > 0) {
      return free[0];
    }
  }
  return start;
}
