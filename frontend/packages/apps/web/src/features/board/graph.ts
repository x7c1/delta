import type { Point, Rect, Size } from './geometry';

/**
 * A graph to lay out, and its layout, in types that are not ELK's, so that
 * only `layout.ts` depends on ELK.
 */

/** A fixed point on a node's side that an edge can end on. */
export interface Port {
  id: string;
  side: 'top' | 'bottom';
  /** How far from the node's left side it lies, px. */
  x: number;
}

/** The space a node keeps between its sides and the nodes in it, px. */
export interface Padding {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

/** A node of the graph. One with nodes in it is drawn around them, no smaller than its size. */
export interface GraphNode extends Size {
  id: string;
  /** The id of the node it is directly in, if it is in one. */
  parent?: string;
  /** The space around the nodes in it, when there are any. */
  padding?: Padding;
  /** The box of its name, relative to its top left corner. Edges are kept clear of the box. */
  name?: Rect;
  /** The fixed points its edges end on, if any; such an edge names the port, not the node. */
  ports?: readonly Port[];
  /** Whether it stands for more than a single node of the board: a group, or a grid of lanes. */
  composite?: boolean;
}

/** An edge between two nodes, or ports, by id. */
export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  /** Its label, to keep room for on its route, near the end where the reader starts. */
  labelBox?: { size: Size; near: 'from' | 'to' };
}

export interface Graph {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
}

/** Where a graph's nodes go, and each edge's route from its start to its end. */
export interface PlacedGraph {
  nodes: Map<string, Rect>;
  edges: Map<string, Point[]>;
}
