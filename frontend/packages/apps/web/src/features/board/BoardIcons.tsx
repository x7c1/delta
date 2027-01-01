/**
 * The glyphs of the board's badges, toolbars and tools, drawn in the app's
 * common icon frame (`Icon`). Each is decorative, so the button or heading it
 * sits in keeps its own accessible name.
 */

import { Icon, type IconProps } from '@delta/ui-kit';

/**
 * A square speech bubble with two lines of text: the discussions of a node or
 * an edge. The same glyph is on the comment badge, the toolbars' discussion
 * button and the comment drawer's heading, so all three read as the
 * discussions. Its bubble is marked (`data-part="bubble"`) so the badge can
 * fill it (see `.delta-board-discussion-icon` in board.css).
 */
export function DiscussionIcon(props: IconProps) {
  return (
    <Icon {...props} name="discussion">
      <path
        data-part="bubble"
        d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-4 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
      />
      <path d="M8 9h8M8 13h5" />
    </Icon>
  );
}

/**
 * A node's box with a small plus beside it: add a node joined to nothing. Not
 * a plain plus, which reads as zoom in beside the zoom controls, nor one in a
 * square, which reads as the button's own border.
 */
export function AddNodeIcon(props: IconProps) {
  return (
    <Icon {...props} name="add-node">
      <rect x="2" y="8" width="10" height="8" rx="1.5" />
      <path d="M15 12h6M18 9v6" />
    </Icon>
  );
}

/**
 * A column with its header, and a small plus beside it: add a lane at the
 * right end.
 */
export function AddLaneIcon(props: IconProps) {
  return (
    <Icon {...props} name="add-lane">
      <rect x="3" y="3" width="9" height="18" rx="2" />
      <path d="M3 8h9M15 12h6M18 9v6" />
    </Icon>
  );
}

/**
 * A dashed frame, as a group is drawn, and a small plus beside it: add a group.
 */
export function AddGroupIcon(props: IconProps) {
  return (
    <Icon {...props} name="add-group">
      <rect x="2" y="5" width="11" height="14" rx="2" strokeDasharray="3 2.5" />
      <path d="M16 12h6M19 9v6" />
    </Icon>
  );
}

/** A box in a dashed frame: the group the selected item is in. */
export function GroupIcon(props: IconProps) {
  return (
    <Icon {...props} name="group">
      <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3.5 2.5" />
      <rect x="8" y="9" width="8" height="6" rx="1" />
    </Icon>
  );
}

/** Three columns side by side: the lane the selected node is in. */
export function LanesIcon(props: IconProps) {
  return (
    <Icon {...props} name="lanes">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </Icon>
  );
}

/** An arrow to the left: move the selected lane one place that way. */
export function ArrowLeftIcon(props: IconProps) {
  return (
    <Icon {...props} name="arrow-left">
      <path d="M20 12H4M10 6l-6 6 6 6" />
    </Icon>
  );
}

/** An arrow to the right: move the selected lane one place that way. */
export function ArrowRightIcon(props: IconProps) {
  return (
    <Icon {...props} name="arrow-right">
      <path d="M4 12h16M14 6l6 6-6 6" />
    </Icon>
  );
}

/** A clock: a comment awaits the agent's reply (see `CommentView`). */
export function ClockIcon(props: IconProps) {
  return (
    <Icon {...props} name="clock">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icon>
  );
}

/**
 * A pencil: write the selected node's note. Not a sheet or a sticky note,
 * which read as pasting something over the node rather than writing in it.
 */
export function PencilIcon(props: IconProps) {
  return (
    <Icon {...props} name="pencil">
      <path d="M4 20l1-4L16 5l3 3L8 19l-4 1z" />
      <path d="M14 7l3 3" />
    </Icon>
  );
}

/** A minus: zoom the drawing out. */
export function MinusIcon(props: IconProps) {
  return (
    <Icon {...props} name="minus">
      <path d="M5 12h14" />
    </Icon>
  );
}

/** The corners of a frame: bring the whole drawing into view. */
export function FitIcon(props: IconProps) {
  return (
    <Icon {...props} name="fit">
      <path d="M5 9V7a2 2 0 0 1 2-2h2M15 5h2a2 2 0 0 1 2 2v2M19 15v2a2 2 0 0 1-2 2h-2M9 19H7a2 2 0 0 1-2-2v-2" />
    </Icon>
  );
}
