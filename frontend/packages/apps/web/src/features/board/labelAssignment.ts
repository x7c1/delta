import { areTooClose, type LabelPlace } from './labelPlaces';

/**
 * Which of its good places (see `labelPlaces.ts`) each label of a board gets, so
 * that no two labels are too close to each other.
 */

/** The good places of one label, the best first. */
export type PlaceChoices = () => Iterable<LabelPlace>;

/**
 * Give each label the best of its places that is clear of the labels before it
 * and of `fixed`. When none is, it takes one from labels that can each move to
 * another of their own places. When that fails too, it is left out.
 */
export function assignPlaces(
  labels: ReadonlyMap<string, PlaceChoices>,
  fixed: readonly LabelPlace[],
): Map<string, LabelPlace> {
  const assigned = new Map<string, LabelPlace>();
  const holdersOf = (place: LabelPlace) =>
    [...assigned].filter(([, other]) => areTooClose(place, other)).map(([id]) => id);
  const assign = (id: string): boolean => {
    for (const place of choicesOf(id)) {
      if (holdersOf(place).length === 0) {
        assigned.set(id, place);
        return true;
      }
    }
    return false;
  };
  function* choicesOf(id: string): Iterable<LabelPlace> {
    for (const place of labels.get(id)?.() ?? []) {
      if (!fixed.some((other) => areTooClose(place, other))) {
        yield place;
      }
    }
  }
  const assignByMoving = (id: string): boolean => {
    for (const place of choicesOf(id)) {
      const held = holdersOf(place).map((other) => [other, assigned.get(other)] as const);
      held.forEach(([other]) => assigned.delete(other));
      assigned.set(id, place);
      if (held.every(([other]) => assign(other))) {
        return true;
      }
      assigned.delete(id);
      held.forEach(([other, before]) => before && assigned.set(other, before));
    }
    return false;
  };
  for (const id of labels.keys()) {
    if (!assign(id)) {
      assignByMoving(id);
    }
  }
  return assigned;
}
