import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Position,
  ReactFlow,
  type Node,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './board.css';
import type { BoardEdge } from '@delta/wire-gen';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { labelCentre, RouteEdgeView, type Ground, type RouteFlowEdge } from './BoardEdgeView';
import { BoardNodeView, type BoardFlowNode } from './BoardNodeView';
import { AddGroupIcon, AddLaneIcon, AddNodeIcon } from './BoardIcons';
import { DrawingTools, type DrawingTool } from './DrawingTools';
import {
  EdgeToolbar,
  GroupToolbar,
  LaneToolbar,
  NodeToolbar,
  RevealNode,
} from './BoardToolbar';
import { boardChanges, type BoardChanges } from './changes';
import { GroupFrames } from './GroupFrames';
import { nameInputRect } from './groupName';
import { FirstView } from './FirstView';
import { KeepViewport } from './KeepViewport';
import { LANE_GAP } from './laneGrid';
import { LaneBands, laneInputRect, laneNameRect } from './LaneBands';
import type { BoardViewport } from './keptViews';
import {
  itemKey,
  NO_DISCUSSIONS_BADGE,
  type CommentBadge,
} from './comments';
import type { CommentReveal } from './useBoardComments';
import { connectTargetAt } from './connect';
import { ConnectionTarget } from './ConnectionTarget';
import { containerOf, nestedGroups, type Container } from './containers';
import { draftItem } from './draft';
import { EditActionsContext } from './editActions';
import { useViewMotion, ViewMotionContext } from './viewMotion';
import {
  editedItem,
  isEdge,
  isGroup,
  isLane,
  isNode,
  labelEdit,
  sameItem,
  type BoardEdit,
  type BoardItem,
} from './items';
import { laneSiblings } from './laneSiblings';
import { anyNodeMoved, type Point, type Rect } from './layout';
import { MAX_TEXT_WIDTH } from './measure';
import type { BoardEditor } from './useBoardEditor';
import type { PlacedBoard } from './useBoardLayout';
import { useChangeMarks, type PendingMark } from './useChangeMarks';
import type { DrawingClicks } from './useClickedComments';
import { LabelGaps } from './LabelGaps';
import { WheelZoom } from './WheelZoom';
import { ZoomControls } from './ZoomControls';

/** How long nodes take to move to a new layout, ms (matches board.css). */
const MOVE_MS = 250;

/** How far the drawing zooms out and in. */
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;

type BoundsFlowNode = Node<Record<string, never>, 'bounds'>;

/** Nothing: the bounds node only gives React Flow's `fitView` the whole drawing. */
function BoundsNodeView() {
  return null;
}

/** The bounds node's id, kept apart from board node ids by its NUL. */
const BOUNDS_NODE_ID = '\u0000bounds';

/**
 * An invisible node spanning the whole drawing. React Flow fits nodes only,
 * and an edge route, a label, a lane or a group can lie outside every node, so this node is what
 * makes a fit (the fit control, or `KeepViewport` when a kept view shows none
 * of the drawing) show all of it, as the first view does from the same bounds
 * (`FirstView`). It cannot be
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
export function isTextField(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

/** `changes` without `draft`, if it is a node (a draft is never marked). */
function withoutDraft(changes: BoardChanges, draft: BoardItem | null): BoardChanges {
  if (draft?.kind !== 'node' || !changes.nodes.has(draft.id)) {
    return changes;
  }
  const nodes = new Set(changes.nodes);
  nodes.delete(draft.id);
  return { ...changes, nodes };
}

/** What the drawing shows of the board's comments, and how it opens them. */
export interface DrawnComments extends DrawingClicks {
  /** The badge of each item with discussions, by `itemKey`. */
  badges: ReadonlyMap<string, CommentBadge>;
  /** What the comment drawer is open on, or `null`. */
  shown: BoardItem | null;
  /** What to bring into view with the drawer, or `null`. */
  reveal: CommentReveal | null;
  /** Whether the drawer is open as the reader left it on an earlier visit. */
  restored: boolean;
  /** Open the comment drawer on a node, an edge, a lane or a group. */
  open: (item: BoardItem) => void;
  /** Close the comment drawer, and clear the selection. */
  close: () => void;
}

/**
 * The badge drawn on `item`: its discussions', or, while the comment drawer is
 * open on an item with none, the empty one that says what is being written
 * about; `null` otherwise.
 */
function badgeOf(comments: DrawnComments, item: BoardItem): CommentBadge | null {
  const badge = comments.badges.get(itemKey(item));
  if (badge !== undefined) {
    return badge;
  }
  const shown = comments.shown;
  return shown !== null && sameItem(shown, item) ? NO_DISCUSSIONS_BADGE : null;
}

function contains({ x, y, width, height }: Rect, point: Point): boolean {
  return point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height;
}

/** The id of the lane whose band `point` of the drawing of `placed` lies on, or `null`. */
function laneAt({ layout }: PlacedBoard, point: Point): string | null {
  for (const [id, lane] of layout.lanes) {
    if (contains(lane, point)) {
      return id;
    }
  }
  return null;
}

/**
 * What a node added at `point` of the drawing of `placed` goes in: the lane whose
 * band is there, or else the innermost group whose frame is; or `null`.
 */
function containerAt(placed: PlacedBoard, point: Point): Container | null {
  const lane = laneAt(placed, point);
  if (lane !== null) {
    return { kind: 'lane', id: lane };
  }
  // The frames around one point are one inside another, the inner ones later.
  const around = nestedGroups(placed.board.groups)
    .filter(({ group }) => {
      const frame = placed.layout.groups.get(group.id)?.frame;
      return frame !== undefined && contains(frame, point);
    })
    .at(-1);
  return around === undefined ? null : { kind: 'group', id: around.group.id };
}

/**
 * Whether `point` of the drawing of `placed` lies on a lane's band or in the
 * gap between two, where most of a label centred on it covers the bands.
 */
function amongLanes(placed: PlacedBoard, { x, y }: Point): boolean {
  return [x - LANE_GAP / 2, x + LANE_GAP / 2].some((beside) => laneAt(placed, { x: beside, y }) !== null);
}

/**
 * What `point` of the drawing of `placed` lies on: a lane, or the gap between
 * two; else a group's frame, all of one colour however deep; else nothing but
 * the drawing. No frame is ever on a lane.
 */
function groundAt(placed: PlacedBoard, point: Point): Ground | null {
  if (amongLanes(placed, point)) {
    return 'lane';
  }
  return [...placed.layout.groups.values()].some(({ frame }) => contains(frame, point))
    ? 'group'
    : null;
}

/** Whether `edge` leaves the node (`out`) or comes into it (`in`); `null` when neither. */
function joinedTo(edge: BoardEdge, node: string | null): 'out' | 'in' | null {
  if (node === null) {
    return null;
  }
  return edge.from === node ? 'out' : edge.to === node ? 'in' : null;
}

/** How much more than its node a note input needs in view, px. */
const NOTE_EDITOR_EXTRA = { width: MAX_TEXT_WIDTH, height: 110 };
const NO_EXTRA = { width: 0, height: 0 };

/**
 * One laid-out board: React Flow with every node at its layout rectangle and
 * every edge along its route. Nodes cannot be dragged; the reader pans and
 * zooms, and hovering an edge or its label highlights that edge.
 *
 * The board's lanes are drawn as bands behind both (see `LaneBands`), and its
 * groups as frames behind those (see `GroupFrames`).
 *
 * The person edits nodes, edges, lanes and groups on the drawing itself, through
 * `editor`.
 * Clicking a node selects it and shows a toolbar of its actions just above it;
 * double-clicking it once selected, or Enter, renames it in place; Delete or Backspace
 * removes it; and double-clicking empty space, or the add-node tool in the
 * column of editing tools at the top left (see `DrawingTools`), adds an
 * unconnected node, in the lane or the group that was double-clicked, if any. The pane draws a board only when it can be edited, so the
 * tools are always shown with it.
 * Dragging the handle at a node's bottom to another node connects the two:
 * the line follows the pointer, and the node a drop would join is outlined
 * (see `ConnectionTarget`). Clicking an edge (along a wide band around its
 * route) or its label selects the edge and shows its toolbar by the label, or
 * by the middle of the route when it has none; double-clicking it once selected, or Enter,
 * opens its label in place, even when it has none yet; Delete or Backspace removes it.
 * Clicking a lane's header selects the lane, which marks its band, and shows its toolbar by its name;
 * the same double-click and keys rename and remove it, and the add-lane tool
 * adds one at the right end. A group is edited the same way by its name, and its
 * toolbar adds a lane in it. One node, edge, lane or group
 * is selected at a time; clicking empty space or Escape clears the selection.
 * The keys act only while focus is in the drawing, which clicking it gives,
 * and never while it is in an input. A node, or a lane's or a group's name, the pane cuts off
 * is brought into view when it is selected or edited, and so are a selected
 * node that goes to another lane or group and the name of a selected lane or group
 * that moves. The toolbars hide while an input is
 * open, while nodes glide, and while the pointer is elsewhere (see `useIdleToolbar`). A comment
 * badge is only about the comments: pointing at it hides the toolbar, and what is selected
 * by its badge shows none until it is itself clicked.
 *
 * Mounted once per board (the pane keys it by session and path), so the view
 * fits the whole drawing, edge routes and labels included, when it is first
 * shown and keeps the reader's pan and zoom across later layouts of it. When a
 * later layout moves or resizes a node, the nodes move to their new places
 * with a short transition while the edges are hidden, which then reappear
 * along their new routes; with `prefers-reduced-motion` everything jumps there
 * at once. A layout that moves no node keeps the edges in view. Once the
 * nodes are in place, the nodes and edges a new version added or changed are
 * marked in the accent colour for a few seconds, then the mark goes at once —
 * unless a person wrote that version
 * (`writtenByPerson`): only the agent's changes, and those made outside
 * Delta, are marked. What a version removed stays where it was, drawn dashed
 * in the danger colour, then fades (or just goes), and only then does the
 * board close up (see `useBoardLayout`). The first version shown marks
 * nothing and removes nothing in place.
 * (Delta's visual-effects setting governs decorative painting, not motion, so
 * it does not apply here.)
 *
 * What has discussions shows a badge (`comments.badges`). The click that
 * selects an item opens the comment drawer on it too (`comments.click`), leaving
 * the focus in the drawing for its keys; the toolbars' discussion button, or a
 * badge, opens it with the focus in its input (`comments.open`), and the badge,
 * clicked again, closes it and clears the selection (`comments.close`). What
 * the drawer is open on (`comments.shown`) is marked by its badge, drawn in the
 * foreground colour and shown even while it has no discussion, to start one. It
 * is always the selected item (see `useClickedComments`).
 *
 * The node under the pointer is marked lightly, as the selected one is, and
 * the edges joined to either are drawn in the accent colour, those leaving it
 * solid and those coming into it dashed (see board.css). An edge between the two
 * is drawn as the one under the pointer has it.
 *
 * React Flow sets itself up in effects after the drawing is first committed:
 * until then edge labels are not drawn and a handle starts no connection. The
 * drawing is `aria-busy` until React Flow reports it ready (`onInit`) and the
 * first view is in place: the one kept from an earlier visit, or the fit. It
 * also shows whether its view is moving (see `viewMotion`).
 */
export function BoardView({
  placed,
  editor,
  writtenByPerson,
  comments,
  initialViewport = null,
  onViewport,
}: {
  placed: PlacedBoard;
  editor: BoardEditor;
  /** Whether a person wrote the board's `revision`. */
  writtenByPerson: (revision: string) => boolean;
  comments: DrawnComments;
  /** Where the reader had panned and zoomed to, or `null` to fit the board. */
  initialViewport?: BoardViewport | null;
  /** Told where the reader pans and zooms to. */
  onViewport?: (viewport: BoardViewport) => void;
}) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [shown, setShown] = useState(placed);
  const [moving, setMoving] = useState(false);
  const [pendingMark, setPendingMark] = useState<PendingMark | null>(null);
  const [ready, setReady] = useState(false);
  // Read once: later moves are React Flow's own.
  const [startAt] = useState(initialViewport);
  // A kept view is where React Flow starts; a fit comes after (`FirstView`).
  const [firstViewPlaced, setFirstViewPlaced] = useState(startAt !== null);
  const onFirstViewPlaced = useCallback(() => setFirstViewPlaced(true), []);
  // The node under the pointer: it and the edges joined to it are marked.
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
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
        changes: withoutDraft(boardChanges(shown.board, placed.board), placed.draft),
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
  const trackMove = useViewMotion(drawing);
  const flow = useRef<ReactFlowInstance<BoardFlowNode | BoundsFlowNode, RouteFlowEdge>>(null);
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

  const selectedNode = selected?.kind === 'node' ? selected.id : null;
  const editingNode =
    editing !== null && (editing.kind === 'label' || editing.kind === 'note') ? editing : null;
  const editingLane = editing?.kind === 'lane-name' ? editing.id : null;
  const editingGroup = editing?.kind === 'group-name' ? editing.id : null;
  const nodes = useMemo(
    (): (BoardFlowNode | BoundsFlowNode)[] => [
      ...placed.board.nodes.flatMap((node): BoardFlowNode[] => {
        const rect = placed.layout.nodes.get(node.id);
        const measured = placed.measured.get(node.id);
        if (rect === undefined || measured === undefined) {
          return [];
        }
        const removing = placed.removing.nodes.has(node.id);
        const isSelected = !removing && isNode(selected, node.id);
        const commentsOpen = !removing && isNode(comments.shown, node.id);
        const isEditing = !removing && editingNode?.id === node.id;
        return [
          {
            id: node.id,
            type: 'board',
            position: { x: rect.x, y: rect.y },
            width: rect.width,
            height: rect.height,
            // Where the handles sit, so React Flow need not measure the node
            // to draw its edges or to start a connection from it.
            handles: [
              { type: 'target', position: Position.Top, x: rect.width / 2, y: 0 },
              { type: 'source', position: Position.Bottom, x: rect.width / 2, y: rect.height },
            ],
            // React Flow drops `measured` when a node object is replaced and
            // never measures again a node with an explicit size and handles,
            // so without this every fit, the fit control's too, waits forever.
            measured: { width: rect.width, height: rect.height },
            // The node being edited or selected is drawn over its neighbours,
            // so its note, growing down while it is edited, is not covered.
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
              hovered: !removing && node.id === hoveredNode,
              draft: isNode(placed.draft, node.id),
              editing: isEditing ? editingNode.kind : null,
              comments: badgeOf(comments, { kind: 'node', id: node.id }),
              commentsOpen,
            },
            ...(removing ? REMOVING_NODE : {}),
          },
        ];
      }),
      ...(placed.bounds === null ? [] : [boundsNode(placed.bounds)]),
    ],
    [placed, marked, selected, hoveredNode, editingNode, comments.shown, comments.badges],
  );
  const edges = useMemo(
    () =>
      placed.board.edges.map((edge): RouteFlowEdge => {
        const removing = placed.removing.edges.has(edge.id);
        const points = placed.layout.edges.get(edge.id) ?? [];
        const labelBox = placed.labels.get(edge.id);
        return {
          id: edge.id,
          type: 'route',
          source: edge.from,
          target: edge.to,
          data: {
            points,
            label: edge.label,
            labelBox,
            ground: points.length > 1 ? groundAt(placed, labelCentre(points, labelBox)) : null,
            changed: !removing && marked.edges.has(edge.id),
            removing,
            selected: !removing && isEdge(selected, edge.id),
            editing: !removing && editing?.kind === 'edge-label' && editing.id === edge.id,
            comments: badgeOf(comments, { kind: 'edge', id: edge.id }),
            commentsOpen: !removing && isEdge(comments.shown, edge.id),
            joined:
              removing ? null : (joinedTo(edge, hoveredNode) ?? joinedTo(edge, selectedNode)),
          },
          ...(removing ? REMOVING_EDGE : {}),
        };
      }),
    [
      placed,
      marked,
      selected,
      selectedNode,
      hoveredNode,
      editing,
      comments.shown,
      comments.badges,
    ],
  );

  // The node the selection or the open input is on, while it is on the board
  // and not being removed.
  const liveNode = (id: string | null) =>
    id === null || placed.removing.nodes.has(id) ? undefined : placed.layout.nodes.get(id);
  const selectedRect = liveNode(selectedNode);
  const focus = editingNode?.id ?? selectedNode;
  const focusRect = liveNode(focus);
  // Whether the selection is the draft while it is being written: nothing can
  // be done to it until the board holds it.
  const posting =
    editor.draft?.posting === true && sameItem(selected, draftItem(editor.draft));
  // Where the selected edge's toolbar goes: over its label's box, or over the
  // middle of its route when it has none; while it is on the board and not
  // being removed.
  const selectedEdge = selected?.kind === 'edge' ? selected.id : null;
  const liveEdgeAnchor = (id: string): Rect | undefined => {
    const points = placed.layout.edges.get(id);
    if (placed.removing.edges.has(id) || points === undefined || points.length < 2) {
      return undefined;
    }
    return placed.labels.get(id) ?? { ...labelCentre(points, undefined), width: 0, height: 0 };
  };
  const edgeAnchor = selectedEdge === null ? undefined : liveEdgeAnchor(selectedEdge);
  // The lanes and the groups on the board, without a draft one.
  const lanes = placed.board.lanes.filter((lane) => !isLane(placed.draft, lane.id));
  const groups = placed.board.groups.filter((group) => !isGroup(placed.draft, group.id));
  const containerOfNode = (id: string) => {
    const node = placed.board.nodes.find((candidate) => candidate.id === id);
    return node === undefined ? null : containerOf(node);
  };
  // The selected lane or group, drafts included; where its name is, and where the
  // name is typed; and what changes when it moves.
  const selectedLane = placed.board.lanes.find((lane) => isLane(selected, lane.id));
  const selectedGroup = placed.board.groups.find((group) => isGroup(selected, group.id));
  const selectedSiblings = selectedLane === undefined ? [] : laneSiblings(lanes, selectedLane.id);
  const laneRect = selectedLane && placed.layout.lanes.get(selectedLane.id);
  const laneName = laneRect && laneNameRect(laneRect);
  const groupRects = selectedGroup && placed.layout.groups.get(selectedGroup.id);
  const nameInput =
    (laneRect && laneInputRect(laneRect)) ??
    (groupRects && nameInputRect(groupRects.frame, groupRects.name));
  const namePlace = [
    selectedLane === undefined ? null : placed.board.lanes.indexOf(selectedLane),
    (selectedLane ?? selectedGroup)?.group,
  ];
  const editingName = editingLane !== null || editingGroup !== null;
  /** Where the part of `item` to keep in view is now: a lane's or a group's is its name. */
  const liveRect = ({ kind, id }: BoardItem): Rect | undefined => {
    if (kind === 'node') {
      return liveNode(id);
    }
    if (kind === 'edge') {
      return liveEdgeAnchor(id);
    }
    if (kind === 'group') {
      return placed.layout.groups.get(id)?.name;
    }
    const lane = placed.layout.lanes.get(id);
    return lane && laneNameRect(lane);
  };
  // What the drawer was last opened on, to bring into view beside it.
  const revealed = comments.reveal?.item;
  const revealedRect =
    revealed === undefined
      ? undefined
      : liveRect(revealed);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTextField(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const remove = event.key === 'Delete' || event.key === 'Backspace';
    const rename =
      event.key === 'Enter' &&
      !(event.target instanceof HTMLElement && event.target.tagName === 'BUTTON');
    // Only what is still drawn is acted on.
    const drawn = selectedRect ?? edgeAnchor ?? laneName ?? groupRects;
    if (event.key === 'Escape') {
      editor.select(null);
    } else if (selected !== null && drawn !== undefined && !posting && (remove || rename)) {
      event.preventDefault();
      if (remove) {
        editor.remove(selected);
      } else {
        editor.startEdit(labelEdit(selected));
      }
    }
  };

  const { startEdit } = editor;
  const {
    click: clickItem,
    takesDoubleClick,
    open: openComments,
    close: closeComments,
  } = comments;
  // What was last clicked by its badge, until the drawing is clicked. Pointing at the
  // item does not bring its toolbar back: the drawer may move it under the pointer.
  const [clickedByBadge, setClickedByBadge] = useState<BoardItem | null>(null);
  const click = useCallback<DrawnComments['click']>(
    (item, event) => {
      setClickedByBadge(null);
      clickItem(item, event);
    },
    [clickItem],
  );
  const editByDoubleClick = useCallback(
    (edit: BoardEdit) => {
      if (takesDoubleClick(editedItem(edit))) {
        startEdit(edit);
      }
    },
    [takesDoubleClick, startEdit],
  );
  const actions = useMemo(
    () => ({
      finishEdit: editor.finishEdit,
      select: click,
      editByDoubleClick,
      // Only the badges use this; the toolbars open the drawer themselves.
      openComments: (item: BoardItem) => {
        setClickedByBadge(item);
        openComments(item);
      },
      closeComments,
    }),
    [editor.finishEdit, editByDoubleClick, click, openComments, closeComments],
  );
  const toolbarShown = editing === null && !moving;
  const toolbarAway = selected !== null && sameItem(clickedByBadge, selected);
  const tools: DrawingTool[] = [
    {
      id: 'add-node',
      label: 'Add a node (or double-click empty space)',
      icon: <AddNodeIcon size={30} />,
      onClick: () => editor.addNode(null),
    },
    {
      id: 'add-lane',
      label: 'Add a lane',
      icon: <AddLaneIcon size={30} />,
      onClick: () => editor.addLane(null),
    },
    {
      id: 'add-group',
      label: 'Add a group',
      icon: <AddGroupIcon size={30} />,
      onClick: editor.addGroup,
    },
  ];
  // The drawer moves what it is on into view beside it, at the zoom the reader has.
  const commentsOnSelected = selected !== null && sameItem(comments.shown, selected);
  // One open as the reader left it keeps the view they left too.
  const revealSelected = editing !== null || !(commentsOnSelected && comments.restored);

  return (
    <EditActionsContext.Provider value={actions}>
      <ViewMotionContext.Provider value={trackMove}>
        <div
          ref={drawing}
          data-testid="board-view"
          tabIndex={-1}
          aria-label="Board drawing"
          aria-busy={!ready || !firstViewPlaced}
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
              event.target.classList.contains('react-flow__pane') &&
              takesDoubleClick(null)
            ) {
              const at = flow.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY });
              editor.addNode(at === undefined ? null : containerAt(placed, at));
            }
          }}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            defaultViewport={startAt ?? undefined}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            nodesDraggable={false}
            // Connecting is by dragging a handle only, and adds the edge
            // through the editor (`onConnectEnd`), never by itself.
            nodesConnectable
            connectOnClick={false}
            elementsSelectable={false}
            // The drawing itself holds the focus and its keys (see above).
            nodesFocusable={false}
            edgesFocusable={false}
            disableKeyboardA11y
            zoomOnDoubleClick={false}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            onNodeClick={(event, node) => {
              if (node.type === 'board' && !placed.removing.nodes.has(node.id)) {
                click({ kind: 'node', id: node.id }, event);
              }
            }}
            onNodeMouseEnter={(_, node) => {
              if (node.type === 'board') {
                setHoveredNode(node.id);
              }
            }}
            onNodeMouseLeave={(_, node) => {
              setHoveredNode((id) => (id === node.id ? null : id));
            }}
            onNodeDoubleClick={(event, node) => {
              if (node.type === 'board' && !placed.removing.nodes.has(node.id) && !posting) {
                const onNote =
                  event.target instanceof Element &&
                  event.target.closest('[data-board-note]') !== null;
                editByDoubleClick({ kind: onNote ? 'note' : 'label', id: node.id });
              }
            }}
            onEdgeClick={(event, edge) => {
              if (!placed.removing.edges.has(edge.id)) {
                click({ kind: 'edge', id: edge.id }, event);
              }
            }}
            onEdgeDoubleClick={(_, edge) => {
              if (!placed.removing.edges.has(edge.id)) {
                editByDoubleClick({ kind: 'edge-label', id: edge.id });
              }
            }}
            onConnectEnd={(_, connection) => {
              const from = connection.fromNode?.id;
              const to =
                from === undefined || connection.to === null
                  ? null
                  : connectTargetAt(placed, from, connection.to);
              if (from !== undefined && to !== null) {
                editor.connect(from, to);
              }
            }}
            onPaneClick={(event) => click(null, event)}
            onInit={(instance) => {
              flow.current = instance;
              setReady(true);
            }}
            proOptions={{ hideAttribution: true }}
          >
            {ready && !firstViewPlaced && (
              <FirstView bounds={placed.bounds} minZoom={MIN_ZOOM} onPlaced={onFirstViewPlaced} />
            )}
            {ready && onViewport !== undefined && placed.bounds !== null && (
              <KeepViewport
                restored={startAt !== null}
                bounds={placed.bounds}
                onChange={onViewport}
              />
            )}
            {placed.bounds !== null && (
              <LabelGaps bounds={placed.bounds} labels={placed.labels} />
            )}
            <WheelZoom minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} />
            <ZoomControls minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} />
            <DrawingTools tools={tools} />
            <GroupFrames
              placed={placed}
              selected={selected}
              editing={editingGroup}
              commentsShown={comments.shown}
              badgeOf={(id) => badgeOf(comments, { kind: 'group', id })}
            />
            <LaneBands
              placed={placed}
              selected={selected}
              editing={editingLane}
              commentsShown={comments.shown}
              badgeOf={(id) => badgeOf(comments, { kind: 'lane', id })}
            />
            <ConnectionTarget placed={placed} />
            {selectedNode !== null && selectedRect !== undefined && toolbarShown && !posting && (
              <NodeToolbar
                key={selectedNode}
                rect={selectedRect}
                lanes={lanes}
                groups={groups}
                container={containerOfNode(selectedNode)}
                onAddAfter={() => editor.addNodeAfter(selectedNode)}
                onNote={() => editor.startEdit({ kind: 'note', id: selectedNode })}
                onMove={(container) => editor.moveNode(selectedNode, container)}
                onDiscussions={() => comments.open({ kind: 'node', id: selectedNode })}
                onRemove={() => editor.remove({ kind: 'node', id: selectedNode })}
                away={toolbarAway}
              />
            )}
            {selectedEdge !== null && edgeAnchor !== undefined && toolbarShown && (
              <EdgeToolbar
                key={selectedEdge}
                at={edgeAnchor}
                onDiscussions={() => comments.open({ kind: 'edge', id: selectedEdge })}
                onRemove={() => editor.remove({ kind: 'edge', id: selectedEdge })}
                away={toolbarAway}
              />
            )}
            {selectedLane !== undefined && laneName !== undefined && toolbarShown && !posting && (
              <LaneToolbar
                key={selectedLane.id}
                rect={laneName}
                lane={selectedLane}
                groups={groups}
                first={selectedSiblings[0]?.id === selectedLane.id}
                last={selectedSiblings.at(-1)?.id === selectedLane.id}
                onMove={(direction) => {
                  // The button may be disabled once the lane has moved.
                  drawing.current?.focus({ preventScroll: true });
                  editor.moveLane(selectedLane.id, direction);
                }}
                onGroup={(group) => editor.moveToGroup({ kind: 'lane', id: selectedLane.id }, group)}
                onDiscussions={() => comments.open({ kind: 'lane', id: selectedLane.id })}
                onRemove={() => editor.remove({ kind: 'lane', id: selectedLane.id })}
                away={toolbarAway}
              />
            )}
            {selectedGroup !== undefined && groupRects !== undefined && toolbarShown && !posting && (
              <GroupToolbar
                key={selectedGroup.id}
                rect={groupRects.name}
                group={selectedGroup}
                groups={groups}
                onAddLane={() => editor.addLane(selectedGroup.id)}
                onGroup={(group) =>
                  editor.moveToGroup({ kind: 'group', id: selectedGroup.id }, group)
                }
                onDiscussions={() => comments.open({ kind: 'group', id: selectedGroup.id })}
                onRemove={() => editor.remove({ kind: 'group', id: selectedGroup.id })}
                away={toolbarAway}
              />
            )}
            {focus !== null && focusRect !== undefined && revealSelected && (
              <RevealNode
                // Its lane or group too, so a node that goes to another is followed.
                target={[
                  editingNode?.kind ?? 'selected',
                  focus,
                  containerOfNode(focus)?.kind,
                  containerOfNode(focus)?.id,
                ].join('\u0000')}
                rect={focusRect}
                extra={editingNode?.kind === 'note' ? NOTE_EDITOR_EXTRA : NO_EXTRA}
                keepZoom={editingNode === null && commentsOnSelected}
              />
            )}
            {selected !== null && nameInput !== undefined && revealSelected && (
              <RevealNode
                // Its place and its width too, so a lane or a group that moves is
                // followed, and a new name is shown whole.
                target={[
                  editingName ? 'name' : 'selected',
                  itemKey(selected),
                  ...namePlace,
                  nameInput.width,
                ].join('\u0000')}
                rect={nameInput}
                extra={NO_EXTRA}
                // Zooming in on a selected lane would hide the lanes it is moved
                // among, and on a group what it holds; only a name being typed must
                // be large enough to read.
                keepZoom={!editingName}
              />
            )}
            {ready && comments.reveal !== null && revealedRect !== undefined && (
              <RevealNode
                target={comments.reveal}
                rect={revealedRect}
                extra={NO_EXTRA}
                beside
                keepZoom={comments.reveal.keepZoom}
              />
            )}
          </ReactFlow>
        </div>
      </ViewMotionContext.Provider>
    </EditActionsContext.Provider>
  );
}
