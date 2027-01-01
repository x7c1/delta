import { useContext, useState, type MouseEvent } from 'react';
import { LABEL_GAPS } from './LabelGaps';
import {
  BaseEdge,
  EdgeLabelRenderer,
  useViewportStore,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { CommentBadgeButton } from './CommentBadge';
import type { CommentBadge } from './comments';
import { halfway, lineStyle, midpoint, routeShape } from './drawing';
import { EditActionsContext } from './editActions';
import { InlineText } from './InlineText';
import { sideOfLine } from './labelPlaces';
import type { Point, Rect } from './layout';
import { EDGE_LABEL_PADDING_X, NOTE_FONT } from './measure';

/**
 * The width of the band along an edge's route that takes the pointer, px:
 * wide enough to click an arrow without aiming at its line.
 */
const EDGE_HIT_WIDTH = 18;
/** The width of the input that opens on an edge with no label, px. */
const EMPTY_LABEL_INPUT_WIDTH = 48;
/**
 * How far an edge's comment badge reaches over its label's box, in screen px
 * like the badge itself: just enough to read as the label's.
 */
const COMMENT_BADGE_OVERLAP = 7;
/**
 * How far above the top of an edge's label the middle of its comment badge
 * sits, in screen px like the badge itself.
 */
const COMMENT_BADGE_RISE = 4;
/**
 * How far an edge's comment badge stands off its line when the edge has no
 * label, in screen px like the badge itself.
 */
const COMMENT_BADGE_STANDOFF = 4;

/** What an edge's label lies on, when not on the drawing itself: a lane's band, or a group's frame. */
export type Ground = 'lane' | 'group';

export type RouteEdgeData = {
  points: readonly Point[];
  label: string | null;
  /** Where the label's box goes; `undefined` when the edge has no label. */
  labelBox: Rect | undefined;
  /**
   * What its label, or its middle when it has none, lies on, whose colour the
   * input for the label has (see board.css); `null` for the drawing.
   */
  ground: Ground | null;
  /** Whether the edge is marked as just added or changed. */
  changed: boolean;
  /** Whether the edge is being removed (see `Removals`). */
  removing: boolean;
  /** Whether the person has selected the edge. */
  selected: boolean;
  /** Whether its label is open in an input. */
  editing: boolean;
  /**
   * Its comment badge, when it has discussions or the comment drawer is open on
   * it (see `NO_DISCUSSIONS_BADGE`).
   */
  comments: CommentBadge | null;
  /** Whether the comment drawer is open on it. */
  commentsOpen: boolean;
  /**
   * Whether it leaves (`out`) or comes into (`in`) the node under the pointer;
   * `null` when it does neither.
   */
  joined: 'out' | 'in' | null;
};
export type RouteFlowEdge = Edge<RouteEdgeData, 'route'>;

/**
 * Where on the drawing an edge's label is centred: the middle of its box, or
 * the middle of the route when it has none.
 */
export function labelCentre(points: readonly Point[], box: Rect | undefined): Point {
  return box === undefined
    ? midpoint(points)
    : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The style that centres an element on `point` of the drawing. */
function centredOn(point: Point) {
  return { transform: `translate(-50%, -50%) translate(${point.x}px, ${point.y}px)` };
}

/**
 * The style that places the input for an edge's label: where the label is, or the
 * middle of the route when it has none, growing both ways from there. When the
 * label is left or right of its edge's line, the end by the line stays put and the
 * input grows away from it, so that typing does not hide the line, nor the edges
 * across it.
 */
function inputPlace(points: readonly Point[], box: Rect | undefined) {
  const line = box === undefined ? null : sideOfLine(box, points);
  if (box === undefined || (line !== 'left' && line !== 'right')) {
    return centredOn(labelCentre(points, box));
  }
  const y = box.y + box.height / 2;
  return line === 'left'
    ? { transform: `translate(0, -50%) translate(${box.x}px, ${y}px)` }
    : { transform: `translate(-100%, -50%) translate(${box.x + box.width}px, ${y}px)` };
}

/**
 * Where an edge's comment badge goes: the style that puts it at its label's
 * top right, as a node's is at the node's top right corner, but mostly beside
 * the label rather than over it, since the label has no margin to spare: its
 * left reaches {@link COMMENT_BADGE_OVERLAP} screen px over the label's box at
 * `zoom`, and its middle is {@link COMMENT_BADGE_RISE} screen px above the
 * box's top. Where the edge's line runs just there, beside the label or above
 * it, the badge goes to the label's top left or bottom right instead, off the line. With
 * no label, it stands {@link COMMENT_BADGE_STANDOFF} screen px off the line at
 * the middle of the route, where the label would be, rather than over it: to
 * the right of a vertical segment, centred on that point down it, or above a
 * horizontal one, centred on it across. `origin` is the point of the badge
 * the style places.
 */
function badgePlace(
  points: readonly Point[],
  box: Rect | undefined,
  zoom: number,
): { style: { transform: string }; origin: 'left' | 'right' | 'bottom' } {
  if (box === undefined) {
    const { point, horizontal } = halfway(points);
    const off = COMMENT_BADGE_STANDOFF / zoom;
    return horizontal
      ? {
          style: { transform: `translate(-50%, -100%) translate(${point.x}px, ${point.y - off}px)` },
          origin: 'bottom',
        }
      : {
          style: { transform: `translate(0, -50%) translate(${point.x + off}px, ${point.y}px)` },
          origin: 'left',
        };
  }
  const line = sideOfLine(box, points);
  const y =
    line === 'above'
      ? box.y + box.height + COMMENT_BADGE_RISE / zoom
      : box.y - COMMENT_BADGE_RISE / zoom;
  if (line === 'right') {
    const x = box.x + COMMENT_BADGE_OVERLAP / zoom;
    return {
      style: { transform: `translate(-100%, -50%) translate(${x}px, ${y}px)` },
      origin: 'right',
    };
  }
  const x = box.x + box.width - COMMENT_BADGE_OVERLAP / zoom;
  return {
    style: { transform: `translate(0, -50%) translate(${x}px, ${y}px)` },
    origin: 'left',
  };
}

/**
 * An edge drawn along the route the layout gave it, as it is, with an
 * arrowhead at its target and its label where `placeLabels` put it, on a part
 * of the route clear of other edges or just beside one. No line is drawn under a
 * label (see `LabelGaps`). The positions React Flow computes from
 * the handles are ignored.
 *
 * While the pointer is over the route (a band {@link EDGE_HIT_WIDTH} wide) or
 * over the label, the edge, its arrowhead and its label's text are drawn in
 * the accent colour, so it is plain which route a label belongs to. The
 * highlight is drawn over the edge rather than by restyling it (see
 * board.css). No mark boxes the label in.
 *
 * Clicking the band selects the edge through React Flow (see `BoardView`);
 * clicking its label selects it here, and double-clicking the label, once selected, opens it
 * in an input. The selected edge is marked lightly, in the faded accent
 * colour, beside its toolbar (see board.css). The edge the comment
 * drawer is open on is drawn heavier in the accent colour, as the hovered one
 * is, so it is plain whose discussions the drawer shows. While its label is
 * open, an input takes the label's place — the same point, size and type,
 * growing with the text (see `inputPlace`) — or, for an edge with no label, a
 * small input sits at the middle of its route.
 *
 * An edge with discussions shows their badge at a corner of its label, or where
 * its label would be when it has none (see `CommentBadgeButton`), which opens
 * the comment drawer on it, or closes it when it is open there; while the drawer is open on the edge, the badge is
 * drawn in the foreground colour, and is there even when the edge has no
 * discussion yet.
 *
 * An edge being removed is drawn dashed in the danger colour and takes no
 * pointer.
 */
export function RouteEdgeView({ id, data }: EdgeProps<RouteFlowEdge>) {
  const { finishEdit, select, editByDoubleClick, openComments, closeComments } =
    useContext(EditActionsContext);
  const [hovered, setHovered] = useState(false);
  const zoom = useViewportStore((state) => state.transform[2]);
  if (data === undefined || data.points.length < 2) {
    return null;
  }
  const { path, arrow } = routeShape(data.points);
  const box = data.labelBox;
  const selected = data.selected && !data.removing;
  const discussionsOpen = data.commentsOpen && !data.removing;
  const highlighted = hovered && !data.removing && !discussionsOpen;
  const joined = discussionsOpen || highlighted ? null : data.joined;
  const badge =
    data.comments === null || data.removing || data.editing
      ? null
      : { of: data.comments, place: badgePlace(data.points, box, zoom) };
  const lightlyMarked = selected && !discussionsOpen && !highlighted && joined === null;
  const look = data.removing
    ? ' delta-board-removing'
    : data.changed
      ? ' delta-board-changed'
      : '';
  const ground = data.ground === null ? '' : ` delta-board-on-${data.ground}`;
  const hover = data.removing
    ? {}
    : {
        onPointerEnter: () => setHovered(true),
        onPointerLeave: () => setHovered(false),
      };
  // The label's own clicks: it lies outside the edge React Flow draws.
  const labelActions = data.removing
    ? {}
    : {
        onClick: (event: MouseEvent) => {
          event.stopPropagation();
          select({ kind: 'edge', id }, event);
        },
        onDoubleClick: (event: MouseEvent) => {
          event.stopPropagation();
          editByDoubleClick({ kind: 'edge-label', id });
        },
      };
  return (
    <>
      <g {...hover} clipPath={LABEL_GAPS} data-selected={selected || undefined}>
        <BaseEdge
          id={id}
          path={path}
          interactionWidth={data.removing ? 0 : EDGE_HIT_WIDTH}
          className={`delta-board-edge${look}${joined === 'in' ? ' delta-board-edge-hidden' : ''}`}
        />
        <path
          d={arrow}
          className={`delta-board-arrow${look}`}
          data-testid="board-edge-arrow"
          data-edge={id}
          data-changed={data.changed || undefined}
          data-hovered={highlighted || undefined}
          data-selected={selected || undefined}
          data-discussions-open={discussionsOpen || undefined}
          data-joined={joined ?? undefined}
        />
        {lightlyMarked && (
          <>
            <path d={path} className="delta-board-edge-selected" />
            <path d={arrow} className="delta-board-arrow-selected" />
          </>
        )}
        {joined !== null && (
          <>
            <path d={path} className={`delta-board-edge-joined delta-board-joined-${joined}`} />
            <path d={arrow} className={`delta-board-arrow-joined delta-board-joined-${joined}`} />
          </>
        )}
        {discussionsOpen && (
          <>
            <path d={path} className="delta-board-edge-discussions-open" />
            <path d={arrow} className="delta-board-arrow-discussions-open" />
          </>
        )}
        {highlighted && (
          <>
            <path d={path} className="delta-board-edge-hover" />
            <path d={arrow} className="delta-board-arrow-hover" />
          </>
        )}
      </g>
      {data.editing && !data.removing ? (
        <EdgeLabelRenderer>
          <div
            className={`delta-board-edge-input absolute${ground}`}
            data-testid="board-edge-label-editor"
            style={inputPlace(data.points, box)}
          >
            <InlineText
              initial={data.label ?? ''}
              placeholder="Label"
              label="Arrow label"
              testId="board-edge-label-input"
              className="delta-board-inline delta-board-inline-edge"
              style={{
                ...lineStyle(NOTE_FONT),
                minWidth: box?.width ?? EMPTY_LABEL_INPUT_WIDTH,
                height: box?.height ?? NOTE_FONT.lineHeight,
                padding: `0 ${EDGE_LABEL_PADDING_X}px`,
              }}
              onDone={finishEdit}
            />
          </div>
        </EdgeLabelRenderer>
      ) : (
        data.label !== null &&
        box !== undefined && (
          <EdgeLabelRenderer>
            <div
              {...hover}
              {...labelActions}
              data-testid={data.removing ? 'board-edge-label-removing' : 'board-edge-label'}
              data-edge={id}
              data-changed={data.changed || undefined}
              data-hovered={highlighted || undefined}
              data-selected={selected || undefined}
              data-discussions-open={discussionsOpen || undefined}
              aria-hidden={data.removing || undefined}
              className={`delta-board-edge-label nodrag nopan absolute whitespace-pre rounded-xs text-fg-muted${look}${highlighted ? ' delta-board-hovered' : ''}${lightlyMarked ? ' delta-board-selected' : ''}${joined === null ? '' : ` delta-board-joined-${joined}`}${discussionsOpen ? ' delta-board-discussions-open' : ''}`}
              style={{
                ...lineStyle(NOTE_FONT),
                padding: `0 ${EDGE_LABEL_PADDING_X}px`,
                ...centredOn(labelCentre(data.points, box)),
              }}
            >
              <span className="delta-board-edge-label-text">{data.label}</span>
            </div>
          </EdgeLabelRenderer>
        )
      )}
      {badge !== null && (
        <EdgeLabelRenderer>
          <CommentBadgeButton
            badge={badge.of}
            open={data.commentsOpen}
            edge={id}
            className="absolute"
            style={badge.place.style}
            origin={badge.place.origin}
            onHover={setHovered}
            onOpen={() => openComments({ kind: 'edge', id })}
            onClose={closeComments}
          />
        </EdgeLabelRenderer>
      )}
    </>
  );
}
