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

export interface GraphNode extends Size {
  id: string;
  /** The fixed points its edges end on, if any; such an edge names the port, not the node. */
  ports?: readonly Port[];
}

/** An edge between two nodes, or ports, by id. */
export interface GraphEdge {
  id: string;
  from: string;
  to: string;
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
