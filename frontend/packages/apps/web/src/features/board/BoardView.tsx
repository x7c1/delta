import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './board.css';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { BoardNodeView, FinishEditContext, type BoardFlowNode } from './BoardNodeView';
import { boardChanges, type BoardChanges } from './changes';
import { lineStyle, routeShape } from './drawing';
import { anyNodeMoved, type Point, type Rect } from './layout';
import { EDGE_LABEL_PADDING_X, MAX_TEXT_WIDTH, NOTE_FONT } from './measure';
import { NodeToolbar, RevealNode } from './NodeToolbar';
import type { BoardEditor } from './useBoardEditor';
import type { PlacedBoard } from './useBoardLayout';
import { useChangeMarks, type PendingMark } from './useChangeMarks';

/** How long nodes take to move to a new layout, ms (matches board.css). */
const MOVE_MS = 250;
/** The width of the band along an edge's route that takes the pointer, px. */
const EDGE_HIT_WIDTH = 8;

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
 * selected, focused, dragged or clicked — a click on it is a click on the
 * empty space under it — is hidden from assistive technology,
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
    // React Flow sets a node's pointer events inline once nodes take clicks;
    // the drawing's empty space must stay the pane's (board.css too).
    style: { pointerEvents: 'none' },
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

/** Whether `target` is a field that takes typed text, whose keys are its own. */
function isTextField(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

/** `changes` without the node `id` (a draft, which is never marked). */
function withoutNode(changes: BoardChanges, id: string | null): BoardChanges {
  if (id === null || !changes.nodes.has(id)) {
    return changes;
  }
  const nodes = new Set(changes.nodes);
  nodes.delete(id);
  return { ...changes, nodes };
}

/** How much more than its node a note input needs in view, px. */
const NOTE_EDITOR_EXTRA = { width: MAX_TEXT_WIDTH, height: 110 };
const NO_EXTRA = { width: 0, height: 0 };

/**
 * One laid-out board: React Flow with every node at its layout rectangle and
 * every edge along its route. Nodes cannot be dragged or connected; the
 * reader pans and zooms, and hovering an edge or its label highlights that
 * edge.
 *
 * The person edits nodes on the drawing itself, through `editor`: clicking a
 * node selects it and shows a toolbar of its actions just above it;
 * double-clicking it, or Enter, renames it in place; Delete or Backspace
 * removes it; clicking empty space or Escape clears the selection; and
 * double-clicking empty space adds an unconnected node. The keys act only
 * while focus is in the drawing, which clicking it gives, and never while it
 * is in an input. A node the pane cuts off is brought into view when it is
 * selected or edited. The toolbar hides while an input is open and while
 * nodes glide.
 *
 * Mounted once per board (the pane keys it by session and path), so the view
 * fits the whole drawing, edge routes and labels included, when it is first
 * shown and keeps the reader's pan and zoom across later layouts of it. When a
 * later layout moves or resizes a node, the nodes move to their new places
 * with a short transition while the edges are hidden, which then reappear
 * along their new routes; with `prefers-reduced-motion` everything jumps there
 * at once. A layout that moves no node keeps the edges in view. Once the
 * nodes are in place, the nodes and edges a new version added or changed are
 * marked in the accent colour for a few seconds, then the mark fades (it just
 * goes, with reduced motion) — unless a person wrote that version
 * (`writtenByPerson`): only the agent's changes, and those made outside
 * Delta, are marked. What a version removed stays where it was, drawn dashed
 * in the danger colour, then fades (or just goes), and only then does the
 * board close up (see `useBoardLayout`). The first version shown marks
 * nothing and removes nothing in place.
 * (Delta's visual-effects setting governs decorative painting, not motion, so
 * it does not apply here.)
 */
export function BoardView({
  placed,
  editor,
  writtenByPerson,
}: {
  placed: PlacedBoard;
  editor: BoardEditor;
  /** Whether a person wrote the board's `revision`. */
  writtenByPerson: (revision: string) => boolean;
}) {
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
    // A layout of the same version (a draft, a removal that ran its time)
    // brings nothing new to mark.
    if (placed.revision !== shown.revision && !writtenByPerson(placed.revision)) {
      // Marked once the nodes have arrived, so the mark is where they are.
      setPendingMark({
        changes: withoutNode(boardChanges(shown.board, placed.board), placed.draft),
        delayMs: moves ? MOVE_MS : 0,
      });
    }
  }
  const marked = useChangeMarks(pendingMark);
  useEffect(() => {
    if (!moving) {
      return;
    }
    const timer = setTimeout(() => setMoving(false), MOVE_MS);
    return () => clearTimeout(timer);
  }, [moving, shown]);

  const { selected, editing } = editor;
  const drawing = useRef<HTMLDivElement>(null);
  // An input that closes takes the focus with it: the drawing takes it back,
  // unless the person has moved it elsewhere (leaving a note field confirms).
  const editingOpen = editing !== null;
  const wasEditing = useRef(editingOpen);
  useEffect(() => {
    const closed = wasEditing.current && !editingOpen;
    wasEditing.current = editingOpen;
    const active = document.activeElement;
    if (closed && (active === null || active === document.body)) {
      drawing.current?.focus({ preventScroll: true });
    }
  }, [editingOpen]);

  const nodes = useMemo(
    (): (BoardFlowNode | BoundsFlowNode)[] => [
      ...placed.board.nodes.flatMap((node): BoardFlowNode[] => {
        const rect = placed.layout.nodes.get(node.id);
        const measured = placed.measured.get(node.id);
        if (rect === undefined || measured === undefined) {
          return [];
        }
        const removing = placed.removing.nodes.has(node.id);
        const isSelected = !removing && selected === node.id;
        const isEditing = !removing && editing?.id === node.id;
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
            // The node being edited or selected is drawn over its neighbours,
            // so the note field that opens under it is not covered.
            zIndex: isEditing || isSelected ? 1 : 0,
            // The role React Flow gives a focusable node; nodes here do not
            // take focus (the drawing does), but are still each a group.
            ariaRole: 'group',
            data: {
              label: node.label,
              note: node.note,
              labelLines: measured.labelLines,
              noteLines: measured.noteLines,
              changed: !removing && marked.nodes.has(node.id),
              removing,
              selected: isSelected,
              draft: node.id === placed.draft,
              editing: isEditing ? editing.kind : null,
            },
            ...(removing ? REMOVING_NODE : {}),
          },
        ];
      }),
      ...(placed.bounds === null ? [] : [boundsNode(placed.bounds)]),
    ],
    [placed, marked, selected, editing],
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

  // The node the selection or the open input is on, while it is on the board
  // and not being removed.
  const live = (id: string | null) =>
    id === null || placed.removing.nodes.has(id) ? undefined : placed.layout.nodes.get(id);
  const selectedRect = live(selected);
  const focus = editing?.id ?? selected;
  const focusRect = live(focus);
  const posting = editor.draft?.posting === true && editor.draft.node.id === selected;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTextField(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === 'Escape') {
      editor.select(null);
    } else if (selected === null || selectedRect === undefined || posting) {
      return;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      editor.removeNode(selected);
    } else if (
      event.key === 'Enter' &&
      !(event.target instanceof HTMLElement && event.target.tagName === 'BUTTON')
    ) {
      event.preventDefault();
      editor.startEdit({ kind: 'label', id: selected });
    }
  };

  return (
    <FinishEditContext.Provider value={editor.finishEdit}>
      <div
        ref={drawing}
        data-testid="board-view"
        tabIndex={-1}
        aria-label="Board drawing"
        className={`delta-board h-full w-full${moving ? ' delta-board--moving' : ''}`}
        onKeyDown={onKeyDown}
        // Clicking the drawing puts focus on it, so its keys work; a field or
        // a button takes the focus itself.
        onPointerDownCapture={(event) => {
          const target = event.target;
          if (
            !(target instanceof HTMLElement) ||
            !(isTextField(target) || target.closest('button') !== null)
          ) {
            drawing.current?.focus({ preventScroll: true });
          }
        }}
        onDoubleClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.classList.contains('react-flow__pane')
          ) {
            editor.addNode(null);
          }
        }}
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
          // The drawing itself holds the focus and its keys (see above).
          nodesFocusable={false}
          edgesFocusable={false}
          disableKeyboardA11y
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          onNodeClick={(_, node) => {
            if (node.type === 'board' && !placed.removing.nodes.has(node.id)) {
              editor.select(node.id);
            }
          }}
          onNodeDoubleClick={(_, node) => {
            if (node.type === 'board' && !placed.removing.nodes.has(node.id) && !posting) {
              editor.startEdit({ kind: 'label', id: node.id });
            }
          }}
          onPaneClick={() => editor.select(null)}
          proOptions={{ hideAttribution: true }}
        >
          <Controls showInteractive={false} />
          {selected !== null && selectedRect !== undefined && editing === null && !moving && !posting && (
            <NodeToolbar
              rect={selectedRect}
              onAddAfter={() => editor.addNode(selected)}
              onRename={() => editor.startEdit({ kind: 'label', id: selected })}
              onNote={() => editor.startEdit({ kind: 'note', id: selected })}
              onRemove={() => {
                // The toolbar goes with the selection; the keys stay here.
                drawing.current?.focus({ preventScroll: true });
                editor.removeNode(selected);
              }}
            />
          )}
          {focus !== null && focusRect !== undefined && (
            <RevealNode
              target={`${editing?.kind ?? 'selected'}\u0000${focus}`}
              rect={focusRect}
              extra={editing?.kind === 'note' ? NOTE_EDITOR_EXTRA : NO_EXTRA}
            />
          )}
        </ReactFlow>
      </div>
    </FinishEditContext.Provider>
  );
}
