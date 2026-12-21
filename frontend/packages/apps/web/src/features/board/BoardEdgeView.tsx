import { useContext, useState, type MouseEvent } from 'react';
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import { CommentBadgeButton } from './CommentBadge';
import type { CommentBadge } from './comments';
import { lineStyle, midpoint, routeShape } from './drawing';
import { EditActionsContext } from './editActions';
import { InlineText } from './InlineText';
import type { Point, Rect } from './layout';
import { EDGE_LABEL_PADDING_X, NOTE_FONT } from './measure';

/**
 * The width of the band along an edge's route that takes the pointer, px:
 * wide enough to click an arrow without aiming at its line.
 */
const EDGE_HIT_WIDTH = 18;
/** The width of the input that opens on an edge with no label, px. */
const EMPTY_LABEL_INPUT_WIDTH = 48;
/** The gap between an edge's label and its comment badge, px. */
const COMMENT_BADGE_GAP = 4;

export type RouteEdgeData = {
  points: readonly Point[];
  label: string | null;
  /** Where the label's box goes; `undefined` when the edge has no label. */
  labelBox: Rect | undefined;
  /** Whether the edge is marked as just added or changed. */
  changed: boolean;
  /** Whether the edge is being removed (see `Removals`). */
  removing: boolean;
  /** Whether the person has selected the edge. */
  selected: boolean;
  /** Whether its label is open in an input. */
  editing: boolean;
  /**
   * Its comment badge, when it has threads or the comment drawer is open on
   * it (see `NO_THREADS_BADGE`).
   */
  comments: CommentBadge | null;
  /** Whether the comment drawer is open on it. */
  commentsOpen: boolean;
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
 * The style that puts an edge's comment badge just right of its label's box,
 * centred on it vertically; or, with no label, on the middle of its route,
 * where the label would be.
 */
function besideLabel(points: readonly Point[], box: Rect | undefined) {
  if (box === undefined) {
    return centredOn(midpoint(points));
  }
  const x = box.x + box.width + COMMENT_BADGE_GAP;
  const y = box.y + box.height / 2;
  return { transform: `translate(0, -50%) translate(${x}px, ${y}px)` };
}

/**
 * An edge drawn along the route the layout gave it, as it is, with an
 * arrowhead at its target and its label where `placeLabels` put it, on a part
 * of the route no other edge shares. The positions React Flow computes from
 * the handles are ignored.
 *
 * While the pointer is over the route (a band {@link EDGE_HIT_WIDTH} wide) or
 * over the label, the edge, its arrowhead and its label are drawn in the
 * accent colour, so it is plain which route a label belongs to. The highlight
 * is drawn over the edge rather than by restyling it, so it comes and goes at
 * once while the change mark keeps its fade (see board.css).
 *
 * Clicking the band selects the edge through React Flow (see `BoardView`);
 * clicking its label selects it here, and double-clicking the label opens it
 * in an input. The selected edge is drawn heavier in the accent colour, with a
 * halo that sets it apart from the hover highlight. While its label is open,
 * an input takes the label's place — the same point, size and type, growing
 * with the text — or, for an edge with no label, a small input sits at the
 * middle of its route.
 *
 * An edge with comment threads shows their badge beside its label, or where
 * its label would be when it has none (see `CommentBadgeButton`), which opens
 * the comment drawer on it; while the drawer is open on the edge, the badge is
 * drawn in the foreground colour, and is there even when the edge has no
 * thread yet.
 *
 * An edge being removed is drawn dashed in the danger colour and takes no
 * pointer.
 */
export function RouteEdgeView({ id, data }: EdgeProps<RouteFlowEdge>) {
  const { finishEdit, select, startEdit, openComments } = useContext(EditActionsContext);
  const [hovered, setHovered] = useState(false);
  if (data === undefined || data.points.length < 2) {
    return null;
  }
  const { path, arrow } = routeShape(data.points);
  const box = data.labelBox;
  const selected = data.selected && !data.removing;
  const highlighted = hovered && !data.removing && !selected;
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
  // The label's own clicks: it lies outside the edge React Flow draws.
  const labelActions = data.removing
    ? {}
    : {
        onClick: (event: MouseEvent) => {
          event.stopPropagation();
          select({ kind: 'edge', id });
        },
        onDoubleClick: (event: MouseEvent) => {
          event.stopPropagation();
          startEdit({ kind: 'edge-label', id });
        },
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
          data-edge={id}
          data-changed={data.changed || undefined}
          data-hovered={highlighted || undefined}
          data-selected={selected || undefined}
        />
        {selected && (
          <>
            <path d={path} className="delta-board-edge-halo" />
            <path d={path} className="delta-board-edge-selected" />
            <path d={arrow} className="delta-board-arrow-selected" />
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
            className="delta-board-edge-input absolute"
            data-testid="board-edge-label-editor"
            style={centredOn(labelCentre(data.points, box))}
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
              aria-hidden={data.removing || undefined}
              className={`delta-board-edge-label nodrag nopan absolute whitespace-pre rounded-sm bg-surface text-fg-muted${look}${highlighted ? ' delta-board-hovered' : ''}${selected ? ' delta-board-selected' : ''}`}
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
      {data.comments !== null && !data.removing && !data.editing && (
        <EdgeLabelRenderer>
          <CommentBadgeButton
            badge={data.comments}
            open={data.commentsOpen}
            edge={id}
            className="absolute"
            style={besideLabel(data.points, box)}
            onOpen={() => openComments({ kind: 'edge', id })}
          />
        </EdgeLabelRenderer>
      )}
    </>
  );
}
