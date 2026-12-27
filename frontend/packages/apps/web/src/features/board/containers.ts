import type { BoardGroup, BoardNode } from '@delta/wire-gen';

/** What a node can be directly in: a lane, or a group. */
export interface Container {
  kind: 'lane' | 'group';
  id: string;
}

/** What holds a node, as the board says it: a lane, a group, or neither. */
type Held = Pick<BoardNode, 'lane' | 'group'>;

/** The lane or the group a node is directly in, or `null` when it is in neither. */
export function containerOf({ lane, group }: Held): Container | null {
  if (lane !== null) {
    return { kind: 'lane', id: lane };
  }
  return group === null ? null : { kind: 'group', id: group };
}

/** The fields of a node that is in `container`, or in neither a lane nor a group. */
export function heldIn(container: Container | null): Held {
  return {
    lane: container?.kind === 'lane' ? container.id : null,
    group: container?.kind === 'group' ? container.id : null,
  };
}

/** Whether `a` and `b` are the same lane or group, or both none. */
export function sameContainer(a: Container | null, b: Container | null): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/** A group, and how many groups it is inside. */
export interface NestedGroup {
  group: BoardGroup;
  depth: number;
}

/**
 * `groups` in the shape they nest: each followed by those in it, siblings in
 * their order.
 */
export function nestedGroups(groups: readonly BoardGroup[]): NestedGroup[] {
  const inside = (outer: string | null, depth: number): NestedGroup[] =>
    groups
      .filter(({ group }) => group === outer)
      .flatMap((group) => [{ group, depth }, ...inside(group.id, depth + 1)]);
  return inside(null, 0);
}

/** `groups` without the group `id` and those inside it: what it can be put in. */
export function groupsOutside(groups: readonly BoardGroup[], id: string): BoardGroup[] {
  const within = new Set([id]);
  for (const { group } of nestedGroups(groups)) {
    if (group.group !== null && within.has(group.group)) {
      within.add(group.id);
    }
  }
  return groups.filter((group) => !within.has(group.id));
}
