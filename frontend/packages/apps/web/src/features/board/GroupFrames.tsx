import { useContext, useState } from 'react';
import { ViewportPortal } from '@xyflow/react';
import { BADGE_SIZE } from './badgeSize';
import { CommentBadgeButton } from './CommentBadge';
import type { CommentBadge } from './comments';
import { nestedGroups } from './containers';
import { lineStyle } from './drawing';
import { EditActionsContext } from './editActions';
import type { Rect } from './geometry';
import { nameInputRect } from './groupName';
import { InlineText } from './InlineText';
import { isGroup, type BoardItem } from './items';
import { LANE_FONT } from './measure';
import type { PlacedBoard } from './useBoardLayout';

/** How far a group's comment badge reaches into its frame, px: not as far as its name. */
const BADGE_INSET = 4;

/**
 * The groups of `placed`, each a dashed frame around what it holds, with its
 * name at the top. The frames are behind the bands of lanes, the edges and the
 * nodes, an inner frame in front of the one around it. The names are in front
 * of the edges: where an edge runs through one although the layout keeps them
 * clear of it (see `groupWrap.ts`), the name covers it with the frame's colour,
 * and takes the pointer in its place. A name longer than the limit (see
 * `measureName`) is cut short with an ellipsis.
 *
 * A frame takes no pointer, so what the pointer does on one, it does on the
 * drawing's empty space. Only its name does: a click selects the group, which
 * marks the frame, and a double-click, once selected, opens the name in an input over it (see
 * `nameInputRect`). A drag from it pans the drawing like one from
 * empty space. Pointing at the name or the group's badge marks the frame at once, as lightly as a
 * selected one, so the reader sees what a click would select; the frame of a
 * group being added, or of the one the comment drawer is open on, keeps its own
 * mark. A group not written yet is drawn as a draft lane is, and its name
 * cannot be opened again while it is being written.
 *
 * A group with discussions shows their badge (see `CommentBadgeButton`) on
 * its frame's top right corner, as a lane does on its band's. The badge of a
 * frame is in front of those of the frames in it, which come near it when the
 * drawing is zoomed out. While the comment drawer is open on a group, its frame
 * is marked, and the badge is there even when it has no discussion yet.
 *
 * Assistive technology is told of each group by its name. While nodes glide to
 * a new layout, the frames move with them (see board.css). Rendered inside
 * React Flow.
 */
export function GroupFrames({
  placed,
  selected,
  editing,
  commentsShown,
  badgeOf,
}: {
  placed: PlacedBoard;
  /** What the person has selected, which may be a group. */
  selected: BoardItem | null;
  /** The id of the group whose name is open in an input, or `null`. */
  editing: string | null;
  /** What the comment drawer is open on, or `null`. */
  commentsShown: BoardItem | null;
  /** The comment badge of the group with an id, if it shows one. */
  badgeOf: (group: string) => CommentBadge | null;
}) {
  const { select, editByDoubleClick, finishEdit, openComments, closeComments } =
    useContext(EditActionsContext);
  // The group whose name or badge is under the pointer: its frame is marked. While the
  // name is open in an input, or once the group is removed (by Delete, say),
  // the name is not drawn and gets no mouseleave: it is forgotten then, or the
  // frame would come back marked with the name (or with the group, by an
  // undo), wherever the pointer had gone meanwhile.
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  if (
    hoveredGroup !== null &&
    (hoveredGroup === editing || !placed.board.groups.some(({ id }) => id === hoveredGroup))
  ) {
    setHoveredGroup(null);
  }
  const hover = (id: string, on: boolean) =>
    setHoveredGroup((hovered) => (on ? id : hovered === id ? null : hovered));
  const drawn = nestedGroups(placed.board.groups).flatMap(({ group: { id, label } }) => {
    const at = placed.layout.groups.get(id);
    if (at === undefined) {
      return [];
    }
    const draft = isGroup(placed.draft, id);
    const isSelected = isGroup(selected, id);
    const discussionsOpen = isGroup(commentsShown, id);
    const hovered = hoveredGroup === id && !draft && !discussionsOpen;
    return [
      {
        id,
        label,
        ...at,
        draft,
        discussionsOpen,
        badge: draft ? null : badgeOf(id),
        marks: {
          'data-draft': draft || undefined,
          'data-selected': isSelected || undefined,
          'data-discussions-open': discussionsOpen || undefined,
        },
        hovered,
        look: `${draft ? ' delta-board-draft' : ''}${isSelected ? ' delta-board-selected' : ''}${hovered ? ' delta-board-hovered' : ''}${discussionsOpen ? ' delta-board-discussions-open' : ''}`,
      },
    ];
  });
  const edited = drawn.find(({ id }) => id === editing);
  const input = edited && nameInputRect(edited.frame, edited.name);
  return (
    <ViewportPortal>
      {drawn.map(({ id, label, frame, marks, hovered, look }) => (
        <div
          key={`frame:${id}`}
          role="group"
          aria-label={label}
          data-testid="board-group"
          {...marks}
          data-hovered={hovered || undefined}
          className={`delta-board-group${look}`}
          style={{ ...placeOf(frame), height: frame.height, pointerEvents: 'none' }}
        />
      ))}
      {drawn
        .filter(({ id }) => id !== editing)
        .map(({ id, label, name, draft, marks }) => (
          <div
            key={`name:${id}`}
            aria-hidden
            data-testid="board-group-name"
            {...marks}
            className="delta-board-group-name truncate text-fg-muted"
            style={{ ...placeOf(name), ...lineStyle(LANE_FONT), pointerEvents: 'auto' }}
            onMouseEnter={() => hover(id, true)}
            onMouseLeave={() => hover(id, false)}
            onClick={(event) => select({ kind: 'group', id }, event)}
            onDoubleClick={() => {
              if (!draft) {
                editByDoubleClick({ kind: 'group-name', id });
              }
            }}
          >
            {label}
          </div>
        ))}
      {/* The outer frames' last, over the inner ones'. */}
      {[...drawn].reverse().map(
        ({ id, frame, badge, discussionsOpen }) =>
          badge !== null && (
            <CommentBadgeButton
              key={`badge:${id}`}
              badge={badge}
              open={discussionsOpen}
              group={id}
              className="delta-board-group-badge absolute top-0 left-0"
              style={{
                transform: `translate(${frame.x + frame.width - BADGE_SIZE}px, ${frame.y + BADGE_INSET - BADGE_SIZE}px)`,
              }}
              origin="bottom-right"
              onHover={(on) => hover(id, on)}
              onOpen={() => openComments({ kind: 'group', id })}
              onClose={closeComments}
            />
          ),
      )}
      {edited !== undefined && input !== undefined && (
        <div
          key={`input:${edited.id}`}
          className="delta-board-group-editor"
          style={{ ...placeOf(input), pointerEvents: 'auto' }}
        >
          <InlineText
            initial={edited.draft ? '' : edited.label}
            placeholder="Name"
            label="Group name"
            testId="board-group-input"
            className="delta-board-inline delta-board-inline-group"
            style={{ ...lineStyle(LANE_FONT), height: input.height }}
            onDone={finishEdit}
          />
        </div>
      )}
    </ViewportPortal>
  );
}

function placeOf({ x, y, width }: Rect) {
  return { transform: `translate(${x}px, ${y}px)`, width };
}
