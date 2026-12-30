import type { Board } from '@delta/wire-gen';

/** A node, an edge, a lane or a group of the board, by its id. */
export interface BoardItem {
  kind: 'node' | 'edge' | 'lane' | 'group';
  id: string;
}

/**
 * Whether `board`, as the server answered it, has `item`. The answer is not
 * checked against its type where it is read, so this is false, rather than a
 * crash, for a board whose lists have an unexpected shape: the pane reads it
 * outside the drawing's error boundary, and the drawing says it cannot be
 * displayed.
 */
export function boardHas(board: Board | undefined, { kind, id }: BoardItem): boolean {
  const items = { node: board?.nodes, edge: board?.edges, lane: board?.lanes, group: board?.groups }[
    kind
  ];
  return Array.isArray(items) && items.some((item) => item.id === id);
}

/** What each kind of item is called to the person. */
export const KIND_NAMES: Record<BoardItem['kind'], string> = {
  node: 'Node',
  edge: 'Arrow',
  lane: 'Lane',
  group: 'Group',
};

/** A node's text open in an input: its label or its note. */
export interface NodeEdit {
  kind: 'label' | 'note';
  /** The node's id. */
  id: string;
}

/** The text open in an input: a node's label or note, an edge's label, or a lane's or a group's name. */
export type BoardEdit =
  | NodeEdit
  | { kind: 'edge-label'; /** The edge's id. */ id: string }
  | { kind: 'lane-name'; /** The lane's id. */ id: string }
  | { kind: 'group-name'; /** The group's id. */ id: string };

/** The node, edge, lane or group whose text `edit` is. */
export function editedItem(edit: BoardEdit): BoardItem {
  switch (edit.kind) {
    case 'label':
    case 'note':
      return { kind: 'node', id: edit.id };
    case 'edge-label':
      return { kind: 'edge', id: edit.id };
    case 'lane-name':
      return { kind: 'lane', id: edit.id };
    case 'group-name':
      return { kind: 'group', id: edit.id };
  }
}

/** The edit that opens the text `item` is known by: a label or a name. */
export function labelEdit({ kind, id }: BoardItem): BoardEdit {
  switch (kind) {
    case 'node':
      return { kind: 'label', id };
    case 'edge':
      return { kind: 'edge-label', id };
    case 'lane':
      return { kind: 'lane-name', id };
    case 'group':
      return { kind: 'group-name', id };
  }
}

/** Whether `item` is the node `id`. */
export function isNode(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'node' && item.id === id;
}

/** Whether `item` is the edge `id`. */
export function isEdge(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'edge' && item.id === id;
}

/** Whether `item` is the lane `id`. */
export function isLane(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'lane' && item.id === id;
}

/** Whether `item` is the group `id`. */
export function isGroup(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'group' && item.id === id;
}

/** Whether `a` and `b` are the same node, edge, lane or group, or both nothing. */
export function sameItem(a: BoardItem | null, b: BoardItem | null): boolean {
  return a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);
}
