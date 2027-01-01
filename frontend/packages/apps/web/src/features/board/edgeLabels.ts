import type { Point, Rect, Size } from './geometry';
import type { GraphEdge } from './graph';
import { assignPlaces, type PlaceChoices } from './labelAssignment';
import {
  areTooClose,
  besideLoop,
  boxedPieces,
  LABEL_APART,
  LABEL_LEAD,
  LABEL_SIDE_BY_SIDE,
  leastBad,
  placesBesideLine,
  placesOnLine,
  type LabelPlace,
  type LabelSurroundings,
} from './labelPlaces';

/**
 * Edge labels: the room a layout is asked to keep for each, and where each goes
 * once the routes are known.
 */

/**
 * How much wider than its label the room a layout keeps for it is, px: what
 * two labels side by side are kept apart by beyond {@link LABEL_APART}, for the
 * comment badge that reaches out past a label's side (see
 * {@link LABEL_SIDE_BY_SIDE}). Half of it is on either side of the label, so
 * two rooms side by side hold all of it between their labels. It is kept for
 * every label, with comments or not, so that adding a comment or opening the
 * comment drawer does not move the drawing. Only the width grows: the badge
 * also reaches above the label, but more height would stretch every drawing
 * down.
 */
export const LABEL_BADGE_ROOM = LABEL_SIDE_BY_SIDE - LABEL_APART;

/**
 * The room a layout keeps for the label of the edge `id`, if it has one: its
 * size with {@link LABEL_BADGE_ROOM} more width.
 */
export function labelRoomOf(
  sizes: { edgeLabels: ReadonlyMap<string, Size> },
  id: string,
): Size | undefined {
  const size = sizes.edgeLabels.get(id);
  return size === undefined ? undefined : { ...size, width: size.width + LABEL_BADGE_ROOM };
}

/**
 * The box of the label of the edge `id` as a graph to lay out has it, if it
 * has one: the room for it (see {@link labelRoomOf}). `near` is the end of the
 * graph's edge that the board's edge starts at.
 */
export function labelBoxOf(
  sizes: { edgeLabels: ReadonlyMap<string, Size> },
  id: string,
  near: 'from' | 'to',
): GraphEdge['labelBox'] {
  const size = labelRoomOf(sizes, id);
  return size === undefined ? undefined : { size, near };
}

/** What a label is kept off, besides edges and other labels. */
export interface LabelGround {
  nodes: ReadonlyMap<string, Rect>;
  lanes: ReadonlyMap<string, Rect>;
  groups: ReadonlyMap<string, { frame: Rect; name: Rect }>;
}

const NO_GROUND: LabelGround = { nodes: new Map(), lanes: new Map(), groups: new Map() };

/**
 * Where each edge label goes: per labelled edge id (those in `labelSizes`),
 * the label's box. No line is drawn under a label, so one that lies over
 * another edge hides where that edge goes. Each label goes to the first of
 * these that is free:
 *
 * 1. on its line, with the line seen on both sides of it (`placesOnLine`);
 * 2. beside its line, where no other edge or label is as near
 *    (`placesBesideLine`);
 * 3. on its line, at an end of a part of it, so that it covers no other edge
 *    but hides where its own turns or ends;
 * 4. where `leastBad` puts it, over whatever is there.
 *
 * The first two are its good places, and the labels share them out so that as
 * many as can have one (`assignPlaces`). The layout keeps room for them where it
 * can (see `GraphEdge.labelBox` and `withLabelRoom`).
 *
 * On a board with groups, a label takes a place across the border of a frame of
 * `on`, or of a lane's band, only when no other of the same kind is free: the
 * border would run through its text.
 *
 * An edge from a node to itself has its label beside it, before all others
 * (`besideLoop`).
 */
export function placeLabels(
  edges: ReadonlyMap<string, readonly Point[]>,
  labelSizes: ReadonlyMap<string, Size>,
  on: LabelGround = NO_GROUND,
): Map<string, Rect> {
  const good = goodLabelPlaces(edges, labelSizes, on);
  const places = new Map(good.places);
  for (const [id, surroundings] of good.crowded) {
    const taken = [...places.values()];
    places.set(
      id,
      placesOnLine(surroundings, 0).find(
        (place) => !taken.some((other) => areTooClose(place, other)),
      ) ?? leastBad(surroundings, taken),
    );
  }
  return new Map(
    [...labelSizes.keys()].flatMap((id) => {
      const place = places.get(id);
      return place === undefined ? [] : [[id, place.box] as const];
    }),
  );
}

/**
 * The good places {@link placeLabels} has for the labels, on their lines or beside
 * them, and the `crowded`: the labels it has none for, with what each is placed among.
 */
export function goodLabelPlaces(
  edges: ReadonlyMap<string, readonly Point[]>,
  labelSizes: ReadonlyMap<string, Size>,
  on: LabelGround = NO_GROUND,
): {
  places: ReadonlyMap<string, LabelPlace>;
  crowded: ReadonlyMap<string, LabelSurroundings>;
} {
  const segments = new Map([...edges].map(([id, points]) => [id, boxedPieces(points)] as const));
  const groups = [...on.groups.values()];
  const ground = {
    nodes: [...on.nodes.values()],
    names: groups.map(({ name }) => name),
    grounds: groups.length === 0 ? [] : [...groups.map(({ frame }) => frame), ...on.lanes.values()],
  };
  const around = new Map<string, LabelSurroundings>();
  const loops = new Map<string, LabelPlace>();
  const choices = new Map<string, PlaceChoices>();
  for (const [id, size] of labelSizes) {
    const own = segments.get(id) ?? [];
    if (own.length === 0) {
      continue;
    }
    const others = [...segments].flatMap(([other, pieces]) => (other === id ? [] : pieces));
    const surroundings = { ...ground, size, own, others };
    around.set(id, surroundings);
    const loop = besideLoop(surroundings);
    if (loop === undefined) {
      choices.set(id, choicesFor(surroundings));
    } else {
      loops.set(id, loop);
    }
  }
  const places = new Map([...loops, ...assignPlaces(choices, [...loops.values()])]);
  return { places, crowded: new Map([...around].filter(([id]) => !places.has(id))) };
}

/** The good places of a label, the best first; those beside the line are worked out when asked for. */
function choicesFor(surroundings: LabelSurroundings): PlaceChoices {
  let onLine: LabelPlace[] | undefined;
  let beside: LabelPlace[] | undefined;
  return function* () {
    yield* (onLine ??= placesOnLine(surroundings, LABEL_LEAD));
    yield* (beside ??= placesBesideLine(surroundings));
  };
}
