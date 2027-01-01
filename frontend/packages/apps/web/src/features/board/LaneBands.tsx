import { useContext, useState } from 'react';
import { ViewportPortal } from '@xyflow/react';
import type { BoardLane } from '@delta/wire-gen';
import { BADGE_SIZE } from './badgeSize';
import { CommentBadgeButton } from './CommentBadge';
import type { CommentBadge } from './comments';
import { lineStyle } from './drawing';
import { EditActionsContext } from './editActions';
import type { Rect } from './geometry';
import { InlineText } from './InlineText';
import { isLane, type BoardItem } from './items';
import { LANE_HEADER } from './laneGrid';
import { LANE_FONT, MAX_TEXT_WIDTH } from './measure';
import type { PlacedBoard } from './useBoardLayout';

/** The narrowest a lane's name input gets, px. */
const MIN_INPUT_WIDTH = 96;
/** The space between the input and the band's sides, px. */
const INPUT_ROOM = 8;
/** How far a lane's comment badge reaches into its band, px. */
const BADGE_INSET = 6;
/** The height of a lane's name input, px. */
const INPUT_HEIGHT = LANE_FONT.lineHeight + 4;

/**
 * Where the name of the lane at `rect` is: the header's height, about the
 * middle of the lane's band, and no wider than a name gets.
 */
export function laneNameRect(rect: Rect): Rect {
  const width = Math.min(rect.width, MAX_TEXT_WIDTH);
  return {
    x: rect.x + (rect.width - width) / 2,
    y: rect.y,
    width,
    height: LANE_HEADER,
  };
}

/**
 * Where the name of the lane at `rect` is typed: over the name, inside the band
 * unless the band is too narrow to type in. Selecting the lane brings this
 * rectangle into view too, before any input is open.
 */
export function laneInputRect(rect: Rect): Rect {
  const name = laneNameRect(rect);
  const width = Math.max(MIN_INPUT_WIDTH, Math.min(name.width, rect.width - 2 * INPUT_ROOM));
  return {
    x: name.x + (name.width - width) / 2,
    y: name.y + (name.height - INPUT_HEIGHT) / 2,
    width,
    height: INPUT_HEIGHT,
  };
}

/**
 * The lanes of `placed`, each a quiet band behind the edges and nodes with its
 * name in the middle of its top. The middle is the band's, not that of the
 * column its nodes stand in, which edges running down beside it push to one
 * side. The band has room for the name, up to a limit (see `measureName`);
 * a longer name is cut short with an ellipsis.
 *
 * A band takes no pointer, so what the pointer does on one, it does on the
 * drawing's empty space. Only its header, the strip at the top with the name,
 * does: a click selects the lane, which marks the whole band, as a selected
 * group's frame is marked, and a double-click, once selected, opens the name in an input in its place. A drag
 * from it pans the drawing like one from empty space. Pointing at the header
 * or the lane's badge marks the band at once, as lightly as a selected one, so the reader sees what
 * a click would select; the band of a lane being added, or of the one the
 * comment drawer is open on, keeps its own mark. A lane not written yet
 * is drawn dashed, as a draft node is, and its name cannot be opened again
 * while it is being written.
 *
 * A lane with discussions shows their badge (see `CommentBadgeButton`) on
 * its top right corner. Zoomed out, the badge grows up and to the left, so it
 * covers neither the name nor the lane to the right. While the comment drawer
 * is open on a lane, its band is marked as a node is, and the badge is there
 * even when the lane has no discussion yet.
 *
 * Assistive technology is told of each lane by its name. While nodes glide to
 * a new layout, the bands move with them (see board.css). Rendered inside
 * React Flow.
 */
export function LaneBands({
  placed,
  selected,
  editing,
  commentsShown,
  badgeOf,
}: {
  placed: PlacedBoard;
  /** What the person has selected, which may be a lane. */
  selected: BoardItem | null;
  /** The id of the lane whose name is open in an input, or `null`. */
  editing: string | null;
  /** What the comment drawer is open on, or `null`. */
  commentsShown: BoardItem | null;
  /** The comment badge of the lane with an id, if it shows one. */
  badgeOf: (lane: string) => CommentBadge | null;
}) {
  const { select, editByDoubleClick, openComments, closeComments } = useContext(EditActionsContext);
  // The lane whose header or badge is under the pointer: its band is marked. A lane
  // removed (by Delete, say) with the pointer still on its header gets no
  // mouseleave: it is forgotten then, or an undo would bring the band back
  // marked, wherever the pointer had gone meanwhile.
  const [hoveredLane, setHoveredLane] = useState<string | null>(null);
  if (hoveredLane !== null && !placed.board.lanes.some(({ id }) => id === hoveredLane)) {
    setHoveredLane(null);
  }
  const hover = (id: string, on: boolean) =>
    setHoveredLane((hovered) => (on ? id : hovered === id ? null : hovered));
  const editedLane = placed.board.lanes.find((lane) => lane.id === editing);
  const editedRect = editedLane && placed.layout.lanes.get(editedLane.id);
  return (
    <ViewportPortal>
      {placed.board.lanes.map((lane) => {
        const rect = placed.layout.lanes.get(lane.id);
        const draft = isLane(placed.draft, lane.id);
        const isSelected = isLane(selected, lane.id);
        const commentsOpen = isLane(commentsShown, lane.id);
        const hovered = hoveredLane === lane.id && !draft && !commentsOpen;
        // While its name is in an input, the band draws no frame of its own
        // beside the input's.
        const framed = editing !== lane.id;
        const badge = draft ? null : badgeOf(lane.id);
        const marks = {
          'data-selected': isSelected || undefined,
          'data-discussions-open': commentsOpen || undefined,
        };
        return (
          rect !== undefined && (
            <div
              key={lane.id}
              role="group"
              aria-label={lane.label}
              data-testid="board-lane"
              data-draft={draft || undefined}
              {...marks}
              data-hovered={hovered || undefined}
              className={`delta-board-lane${draft ? ' delta-board-draft' : ''}${framed && isSelected ? ' delta-board-selected' : ''}${framed && hovered ? ' delta-board-hovered' : ''}${framed && commentsOpen ? ' delta-board-discussions-open' : ''}`}
              style={{
                transform: `translate(${rect.x}px, ${rect.y}px)`,
                width: rect.width,
                height: rect.height,
                pointerEvents: 'none',
              }}
            >
              <div
                data-testid="board-lane-header"
                {...marks}
                className="delta-board-lane-header"
                style={{ height: LANE_HEADER, pointerEvents: 'auto' }}
                onMouseEnter={() => hover(lane.id, true)}
                onMouseLeave={() => hover(lane.id, false)}
                onClick={(event) => select({ kind: 'lane', id: lane.id }, event)}
                onDoubleClick={() => {
                  if (!draft) {
                    editByDoubleClick({ kind: 'lane-name', id: lane.id });
                  }
                }}
              >
                {editing !== lane.id && (
                  <div
                    aria-hidden
                    className="delta-board-lane-name absolute inset-x-0 mx-auto truncate text-center text-fg-muted"
                    style={{
                      ...lineStyle(LANE_FONT),
                      maxWidth: MAX_TEXT_WIDTH,
                      top: (LANE_HEADER - LANE_FONT.lineHeight) / 2,
                    }}
                  >
                    {lane.label}
                  </div>
                )}
              </div>
              {badge !== null && (
                <CommentBadgeButton
                  badge={badge}
                  open={commentsOpen}
                  className="absolute"
                  style={{ top: BADGE_INSET - BADGE_SIZE, right: 0, pointerEvents: 'auto' }}
                  origin="bottom-right"
                  onHover={(on) => hover(lane.id, on)}
                  onOpen={() => openComments({ kind: 'lane', id: lane.id })}
                  onClose={closeComments}
                />
              )}
            </div>
          )
        );
      })}
      {editedLane !== undefined && editedRect !== undefined && (
        <LaneNameInput
          key={editedLane.id}
          lane={editedLane}
          at={laneInputRect(editedRect)}
          draft={isLane(placed.draft, editedLane.id)}
        />
      )}
    </ViewportPortal>
  );
}

/**
 * A lane's name open in an input at `at` (see `laneInputRect`), in the name's
 * type. After the bands rather than in one, so that an input wider than its
 * band is over the lanes beside it.
 */
function LaneNameInput({ lane, at, draft }: { lane: BoardLane; at: Rect; draft: boolean }) {
  const { finishEdit } = useContext(EditActionsContext);
  return (
    <div
      className="delta-board-lane-editor"
      style={{
        transform: `translate(${at.x}px, ${at.y}px)`,
        width: at.width,
        pointerEvents: 'auto',
      }}
    >
      <InlineText
        initial={draft ? '' : lane.label}
        placeholder="Name"
        label="Lane name"
        testId="board-lane-input"
        className="delta-board-inline delta-board-inline-lane"
        style={{ ...lineStyle(LANE_FONT), height: at.height }}
        onDone={finishEdit}
      />
    </div>
  );
}
