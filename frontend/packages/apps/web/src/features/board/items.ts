/** A node, an edge or a lane of the board, by its id. */
export interface BoardItem {
  kind: 'node' | 'edge' | 'lane';
  id: string;
}

/** What each kind of item is called to the person. */
export const KIND_NAMES: Record<BoardItem['kind'], string> = {
  node: 'Node',
  edge: 'Arrow',
  lane: 'Lane',
};

/** A node's text open in an input: its label or its note. */
export interface NodeEdit {
  kind: 'label' | 'note';
  /** The node's id. */
  id: string;
}

/** The text open in an input: a node's label or note, an edge's label, or a lane's name. */
export type BoardEdit =
  | NodeEdit
  | { kind: 'edge-label'; /** The edge's id. */ id: string }
  | { kind: 'lane-name'; /** The lane's id. */ id: string };

/** The node, edge or lane whose text `edit` is. */
export function editedItem(edit: BoardEdit): BoardItem {
  switch (edit.kind) {
    case 'label':
    case 'note':
      return { kind: 'node', id: edit.id };
    case 'edge-label':
      return { kind: 'edge', id: edit.id };
    case 'lane-name':
      return { kind: 'lane', id: edit.id };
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

/** Whether `a` and `b` are the same node, edge or lane, or both nothing. */
export function sameItem(a: BoardItem | null, b: BoardItem | null): boolean {
  return a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);
}
