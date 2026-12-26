import type { BoardLane } from '@delta/wire-gen';

/**
 * The lanes in the same group as the lane `id`, or in none when it is in none,
 * itself included, from left to right: the lanes it can be put in front of.
 * Empty when `lanes` has no such lane.
 */
export function laneSiblings(lanes: readonly BoardLane[], id: string): BoardLane[] {
  const group = lanes.find((lane) => lane.id === id)?.group;
  return lanes.filter((lane) => lane.group === group);
}
