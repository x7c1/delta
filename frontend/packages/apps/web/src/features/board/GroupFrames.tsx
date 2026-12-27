import { useContext } from 'react';
import { ViewportPortal } from '@xyflow/react';
import { BADGE_SIZE, CommentBadgeButton } from './CommentBadge';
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
 * marks the name and the frame, and a double-click opens the name in an input
 * over it (see `nameInputRect`). A drag from it pans the drawing like one from
 * empty space. A group not written yet is drawn as a draft lane is, and its name
 * cannot be opened again while it is being written.
 *
 * A group with comment threads shows their badge (see `CommentBadgeButton`) on
 * its frame's top right corner, as a lane does on its band's. The badge of a
 * frame is in front of those of the frames in it, which come near it when the
 * drawing is zoomed out. While the comment drawer is open on a group, its name
 * and frame are marked, and the badge is there even when it has no thread yet.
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
  const { select, startEdit, finishEdit, openComments, closeComments } =
    useContext(EditActionsContext);
  const drawn = nestedGroups(placed.board.groups).flatMap(({ group: { id, label } }) => {
    const at = placed.layout.groups.get(id);
    if (at === undefined) {
      return [];
    }
    const draft = isGroup(placed.draft, id);
    const isSelected = isGroup(selected, id);
    const threadsOpen = isGroup(commentsShown, id);
    return [
      {
        id,
        label,
        ...at,
        draft,
        threadsOpen,
        badge: draft ? null : badgeOf(id),
        marks: {
          'data-draft': draft || undefined,
          'data-selected': isSelected || undefined,
          'data-threads-open': threadsOpen || undefined,
        },
        look: `${draft ? ' delta-board-draft' : ''}${isSelected ? ' delta-board-selected' : ''}${threadsOpen ? ' delta-board-threads-open' : ''}`,
      },
    ];
  });
  const edited = drawn.find(({ id }) => id === editing);
  const input = edited && nameInputRect(edited.frame, edited.name);
  return (
    <ViewportPortal>
      {drawn.map(({ id, label, frame, marks, look }) => (
        <div
          key={`frame:${id}`}
          role="group"
          aria-label={label}
          data-testid="board-group"
          {...marks}
          className={`delta-board-group${look}`}
          style={{ ...placeOf(frame), height: frame.height, pointerEvents: 'none' }}
        />
      ))}
      {drawn
        .filter(({ id }) => id !== editing)
        .map(({ id, label, name, draft, marks, look }) => (
          <div
            key={`name:${id}`}
            aria-hidden
            data-testid="board-group-name"
            {...marks}
            className={`delta-board-group-name truncate text-fg-muted${look}`}
            style={{ ...placeOf(name), ...lineStyle(LANE_FONT), pointerEvents: 'auto' }}
            onClick={() => select({ kind: 'group', id })}
            onDoubleClick={() => {
              if (!draft) {
                startEdit({ kind: 'group-name', id });
              }
            }}
          >
            {label}
          </div>
        ))}
      {/* The outer frames' last, over the inner ones'. */}
      {[...drawn].reverse().map(
        ({ id, frame, badge, threadsOpen }) =>
          badge !== null && (
            <CommentBadgeButton
              key={`badge:${id}`}
              badge={badge}
              open={threadsOpen}
              group={id}
              className="delta-board-group-badge absolute top-0 left-0"
              style={{
                transform: `translate(${frame.x + frame.width - BADGE_SIZE}px, ${frame.y + BADGE_INSET - BADGE_SIZE}px)`,
              }}
              origin="bottom-right"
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
