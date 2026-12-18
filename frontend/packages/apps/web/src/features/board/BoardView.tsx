import { useEffect, useMemo, useState } from 'react';
import {
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './board.css';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { boardChanges } from './changes';
import { lineStyle, routeShape } from './drawing';
import { anyNodeMoved, type Point, type Rect } from './layout';
import {
  EDGE_LABEL_PADDING_X,
  LABEL_FONT,
  NODE_BORDER,
  NODE_PADDING_X,
  NODE_PADDING_Y,
  NOTE_FONT,
  NOTE_GAP,
} from './measure';
import type { PlacedBoard } from './useBoardLayout';
import { useChangeMarks, type PendingMark } from './useChangeMarks';

/** How long nodes take to move to a new layout, ms (matches board.css). */
const MOVE_MS = 250;
/** The width of the band along an edge's route that takes the pointer, px. */
const EDGE_HIT_WIDTH = 8;

type BoardNodeData = {
  labelLines: string[];
  noteLines: string[];
  /** Whether the node is marked as just added or changed. */
  changed: boolean;
  /** Whether the node is being removed (see `Removals`). */
  removing: boolean;
};
type BoardFlowNode = Node<BoardNodeData, 'board'>;
type BoundsFlowNode = Node<Record<string, never>, 'bounds'>;
type RouteEdgeData = {
  points: readonly Point[];
  label: string | null;
  /** Where the label's box goes; `undefined` when the edge has no label. */
  labelBox: Rect | undefined;
  /** Whether the edge is marked as just added or changed. */
  changed: boolean;
  /** Whether the edge is being removed (see `Removals`). */
  removing: boolean;
};
type RouteFlowEdge = Edge<RouteEdgeData, 'route'>;

/**
 * A board node: the lines its label and note were measured as, in the type
 * they were measured in, so it renders at exactly the size the layout placed.
 * Its handles are invisible anchors React Flow needs to draw an edge at all;
 * the edges themselves follow the layout's routes, not the handles.
 *
 * A node being removed is drawn dashed in the danger colour (see board.css).
 */
function BoardNodeView({ data }: NodeProps<BoardFlowNode>) {
  const look = data.removing
    ? 'delta-board-node-removing'
    : `border-border-strong bg-surface-elevated text-fg shadow-sm${data.changed ? ' delta-board-changed' : ''}`;
  return (
    <div
      data-testid={data.removing ? 'board-node-removing' : 'board-node'}
      data-changed={data.changed || undefined}
      className={`delta-board-node box-border h-full w-full rounded-md ${look}`}
      style={{
        borderWidth: NODE_BORDER,
        borderStyle: data.removing ? 'dashed' : 'solid',
        padding: `${NODE_PADDING_Y}px ${NODE_PADDING_X}px`,
      }}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="delta-board-handle"
      />
      {data.labelLines.map((line, index) => (
        <div key={index} className="whitespace-pre" style={lineStyle(LABEL_FONT)}>
          {line}
        </div>
      ))}
      {data.noteLines.length > 0 && (
        <div
          className={data.removing ? undefined : 'text-fg-muted'}
          style={{ marginTop: NOTE_GAP }}
        >
          {data.noteLines.map((line, index) => (
            <div key={index} className="whitespace-pre" style={lineStyle(NOTE_FONT)}>
              {line}
            </div>
          ))}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="delta-board-handle"
      />
    </div>
  );
}

/**
 * An edge drawn along the route the layout gave it, as it is, with an
 * arrowhead at its target and its label where `placeLabels` put it, on a part
 * of the route no other edge shares. The positions React Flow computes from
 * the handles are ignored.
 *
 * While the pointer is over the route (a hit area {@link EDGE_HIT_WIDTH} wide)
 * or over the label, the edge, its arrowhead and its label are drawn in the
 * accent colour, so it is plain which route a label belongs to. Hovering
 * selects nothing. The highlight is drawn over the edge rather than by
 * restyling it, so it comes and goes at once while the change mark keeps its
 * fade (see board.css).
 *
 * An edge being removed is drawn dashed in the danger colour and takes no
 * pointer.
 */
function RouteEdgeView({ id, data }: EdgeProps<RouteFlowEdge>) {
  const [hovered, setHovered] = useState(false);
  if (data === undefined || data.points.length < 2) {
    return null;
  }
  const { path, arrow } = routeShape(data.points);
  const box = data.labelBox;
  const highlighted = hovered && !data.removing;
  const look = data.removing
    ? ' delta-board-removing'
    : data.changed
      ? ' delta-board-changed'
      : '';
  const hover = data.removing
    ? {}
    : {
        onPointerEnter: () => setHovered(true),
        onPointerLeave: () => setHovered(false),
      };
  return (
    <>
      <g {...hover}>
        <BaseEdge
          id={id}
          path={path}
          interactionWidth={data.removing ? 0 : EDGE_HIT_WIDTH}
          className={`delta-board-edge${look}`}
        />
        <path
          d={arrow}
          className={`delta-board-arrow${look}`}
          data-testid="board-edge-arrow"
          data-changed={data.changed || undefined}
          data-hovered={highlighted || undefined}
        />
        {highlighted && (
          <>
            <path d={path} className="delta-board-edge-hover" />
            <path d={arrow} className="delta-board-arrow-hover" />
          </>
        )}
      </g>
      {data.label !== null && box !== undefined && (
        <EdgeLabelRenderer>
          <div
            {...hover}
            data-testid={data.removing ? 'board-edge-label-removing' : 'board-edge-label'}
            data-changed={data.changed || undefined}
            data-hovered={highlighted || undefined}
            aria-hidden={data.removing || undefined}
            className={`delta-board-edge-label absolute whitespace-pre rounded-sm bg-surface text-fg-muted${look}${highlighted ? ' delta-board-hovered' : ''}`}
            style={{
              ...lineStyle(NOTE_FONT),
              padding: `0 ${EDGE_LABEL_PADDING_X}px`,
              transform: `translate(-50%, -50%) translate(${box.x + box.width / 2}px, ${box.y + box.height / 2}px)`,
            }}
          >
            <span className="delta-board-edge-label-text">{data.label}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** Nothing: the bounds node only gives `fitView` the whole drawing. */
function BoundsNodeView() {
  return null;
}

/** The bounds node's id, kept apart from board node ids by its NUL. */
const BOUNDS_NODE_ID = '\u0000bounds';

/**
 * An invisible node spanning the whole drawing. React Flow fits nodes only,
 * and an edge route or label can lie outside every node, so this node is what
 * makes the first view and the fit control show all of it. It cannot be
 * selected, focused, dragged or clicked, is hidden from assistive technology,
 * and renders no `board-node`.
 */
function boundsNode(bounds: Rect): BoundsFlowNode {
  return {
    id: BOUNDS_NODE_ID,
    type: 'bounds',
    position: { x: bounds.x, y: bounds.y },
    width: bounds.width,
    height: bounds.height,
    // Its size as measured, like a board node's, so no fit waits for React
    // Flow to measure it: the layout decides every size in the pane.
    measured: { width: bounds.width, height: bounds.height },
    data: {},
    selectable: false,
    focusable: false,
    draggable: false,
    connectable: false,
    zIndex: -1,
    className: 'delta-board-bounds',
    domAttributes: { 'aria-hidden': true },
  };
}

/**
 * What sets a node being removed apart from the live ones, besides its look:
 * it cannot be selected or focused, takes no pointer, and is hidden from
 * assistive technology without the role the live nodes have. It still counts
 * in the fit bounds, since it holds its place.
 */
const REMOVING_NODE = {
  selectable: false,
  focusable: false,
  ariaRole: 'presentation',
  className: 'delta-board-removing',
  style: { pointerEvents: 'none' },
  domAttributes: { 'aria-hidden': true },
} satisfies Partial<BoardFlowNode>;

/** What sets an edge being removed apart, as {@link REMOVING_NODE} a node. */
const REMOVING_EDGE = {
  selectable: false,
  focusable: false,
  ariaRole: 'presentation',
  className: 'delta-board-removing',
  domAttributes: { 'aria-hidden': true },
} satisfies Partial<RouteFlowEdge>;

const NODE_TYPES = { board: BoardNodeView, bounds: BoundsNodeView };
const EDGE_TYPES = { route: RouteEdgeView };

/**
 * One laid-out board, read-only: React Flow with every node at its layout
 * rectangle and every edge along its route. Nodes cannot be dragged,
 * connected, selected or deleted; the reader pans and zooms, and hovering an
 * edge or its label highlights that edge.
 *
 * Mounted once per board (the pane keys it by session and path), so the view
 * fits the whole drawing, edge routes and labels included, when it is first
 * shown and keeps the reader's pan and zoom across later layouts of it. When a
 * later layout moves or resizes a node, the nodes move to their new places
 * with a short transition while the edges are hidden, which then reappear
 * along their new routes; with `prefers-reduced-motion` everything jumps there
 * at once. A layout that moves no node keeps the edges in view. Once the
 * nodes are in place, the nodes and edges the new version added or changed
 * are marked in the accent colour for a few seconds, then the mark fades (it
 * just goes, with reduced motion). What a version removed stays where it was,
 * drawn dashed in the danger colour, then fades (or just goes), and only
 * then does the board close up (see `useBoardLayout`). The first version
 * shown marks nothing and removes nothing in place.
 * (Delta's visual-effects setting governs decorative painting, not motion, so
 * it does not apply here.)
 */
export function BoardView({ placed }: { placed: PlacedBoard }) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [shown, setShown] = useState(placed);
  const [moving, setMoving] = useState(false);
  const [pendingMark, setPendingMark] = useState<PendingMark | null>(null);
  if (shown !== placed) {
    const moves = !reduceMotion && anyNodeMoved(shown.layout, placed.layout);
    // Set in the same render as the new positions, so the transition is
    // already in place when they change.
    setShown(placed);
    setMoving(moves);
    // Marked once the nodes have arrived, so the mark is where they are.
    setPendingMark({
      changes: boardChanges(shown.board, placed.board),
      delayMs: moves ? MOVE_MS : 0,
    });
  }
  const marked = useChangeMarks(pendingMark);
  useEffect(() => {
    if (!moving) {
      return;
    }
    const timer = setTimeout(() => setMoving(false), MOVE_MS);
    return () => clearTimeout(timer);
  }, [moving, shown]);

  const nodes = useMemo(
    (): (BoardFlowNode | BoundsFlowNode)[] => [
      ...placed.board.nodes.flatMap((node): BoardFlowNode[] => {
        const rect = placed.layout.nodes.get(node.id);
        const measured = placed.measured.get(node.id);
        if (rect === undefined || measured === undefined) {
          return [];
        }
        const removing = placed.removing.nodes.has(node.id);
        return [
          {
            id: node.id,
            type: 'board',
            position: { x: rect.x, y: rect.y },
            width: rect.width,
            height: rect.height,
            // Where the invisible handles sit, so React Flow need not measure
            // the node to draw its edges.
            handles: [
              { type: 'target', position: Position.Top, x: rect.width / 2, y: 0 },
              { type: 'source', position: Position.Bottom, x: rect.width / 2, y: rect.height },
            ],
            // React Flow drops `measured` when a node object is replaced and
            // never measures again a node with an explicit size and handles,
            // so without this every fit, the fit control's too, waits forever.
            measured: { width: rect.width, height: rect.height },
            data: {
              labelLines: measured.labelLines,
              noteLines: measured.noteLines,
              changed: !removing && marked.nodes.has(node.id),
              removing,
            },
            ...(removing ? REMOVING_NODE : {}),
          },
        ];
      }),
      ...(placed.bounds === null ? [] : [boundsNode(placed.bounds)]),
    ],
    [placed, marked],
  );
  const edges = useMemo(
    () =>
      placed.board.edges.map((edge): RouteFlowEdge => {
        const removing = placed.removing.edges.has(edge.id);
        return {
          id: edge.id,
          type: 'route',
          source: edge.from,
          target: edge.to,
          data: {
            points: placed.layout.edges.get(edge.id) ?? [],
            label: edge.label,
            labelBox: placed.labels.get(edge.id),
            changed: !removing && marked.edges.has(edge.id),
            removing,
          },
          ...(removing ? REMOVING_EDGE : {}),
        };
      }),
    [placed, marked],
  );

  return (
    <div
      data-testid="board-view"
      className={`delta-board h-full w-full${moving ? ' delta-board--moving' : ''}`}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.1 }}
        minZoom={0.1}
        maxZoom={2}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        proOptions={{ hideAttribution: true }}
      >
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
