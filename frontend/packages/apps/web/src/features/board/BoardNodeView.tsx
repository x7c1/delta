import { useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { BADGE_SIZE } from './badgeSize';
import { CommentBadgeButton } from './CommentBadge';
import type { CommentBadge } from './comments';
import { lineStyle } from './drawing';
import { EditActionsContext } from './editActions';
import { InlineText } from './InlineText';
import {
  LABEL_FONT,
  NODE_BORDER,
  NODE_PADDING_X,
  NODE_PADDING_Y,
  NOTE_FONT,
  NOTE_GAP,
} from './measure';

export type BoardNodeData = {
  label: string;
  note: string | null;
  labelLines: string[];
  noteLines: string[];
  /** Whether the node is marked as just added or changed. */
  changed: boolean;
  /** Whether the node is being removed (see `Removals`). */
  removing: boolean;
  /** Whether the person has selected the node. */
  selected: boolean;
  /** Whether the pointer is on the node. */
  hovered: boolean;
  /** Whether the node is a draft, not written yet (see `withDraft`). */
  draft: boolean;
  /** Which of its texts is open in an input, if any. */
  editing: 'label' | 'note' | null;
  /**
   * Its comment badge, when it has discussions or the comment drawer is open on
   * it (see `NO_DISCUSSIONS_BADGE`).
   */
  comments: CommentBadge | null;
  /** Whether the comment drawer is open on it. */
  commentsOpen: boolean;
};
export type BoardFlowNode = Node<BoardNodeData, 'board'>;

/**
 * A board node: the lines its label and note were measured as, in the type
 * they were measured in, so it renders at exactly the size the layout placed.
 * Its handles are the anchors React Flow needs to draw an edge at all; the
 * edges themselves follow the layout's routes, not the handles. The one at
 * the bottom, where arrows leave, shows as a small dot while the pointer is on
 * the node or it is selected, and is dragged to another node to connect the
 * two (see `BoardView`); a draft and a node being removed have none to drag.
 *
 * A node being removed is drawn dashed in the danger colour, a draft dashed in
 * the accent colour, and the node the comment drawer is open on with its own
 * border in the accent, so it is plain whose discussions the drawer shows (see
 * board.css). The selected node and the node under the pointer are marked
 * lightly, by a thin border in the faded accent.
 *
 * While its label is being edited, an input takes the label's place inside
 * the box, in the label's type, and the box keeps its laid-out size: a longer name scrolls inside the input. Its note is edited
 * the same way, in place of the note's lines (under the label, for a node
 * with no note yet), but the field grows with the text and the box grows
 * down with it, over what lies below, until the note is saved and the board
 * laid out again. Double-clicking the note opens it; double-clicking
 * anywhere else on the node, its name (see `BoardView`).
 *
 * A node with discussions shows their badge centred on its top right
 * corner (see `CommentBadgeButton`), which opens the comment drawer on it, or
 * closes it when it is open there;
 * while the drawer is open on the node, the badge is drawn in the foreground
 * colour, and is there even when the node has no discussion yet.
 *
 * Its label and note are centred in the box by their glyphs (see board.css).
 */
export function BoardNodeView({ id, data }: NodeProps<BoardFlowNode>) {
  const { finishEdit, openComments, closeComments } = useContext(EditActionsContext);
  const look = data.removing
    ? 'delta-board-node-removing'
    : `border-border-strong bg-surface-elevated text-fg shadow-sm${data.changed ? ' delta-board-changed' : ''}${data.selected ? ' delta-board-selected' : ''}${data.hovered ? ' delta-board-node-hovered' : ''}${data.commentsOpen ? ' delta-board-discussions-open' : ''}${data.draft ? ' delta-board-draft' : ''}`;
  return (
    <div
      data-testid={data.removing ? 'board-node-removing' : 'board-node'}
      data-changed={data.changed || undefined}
      data-selected={data.selected || undefined}
      data-discussions-open={(data.commentsOpen && !data.removing) || undefined}
      data-draft={data.draft || undefined}
      data-editing={data.editing ?? undefined}
      className={`delta-board-node relative box-border flex w-full flex-col justify-center rounded-sm ${data.editing === 'note' ? 'min-h-full' : 'h-full'} ${look}`}
      style={{
        borderWidth: NODE_BORDER,
        borderStyle: data.removing || data.draft ? 'dashed' : 'solid',
        padding: `${NODE_PADDING_Y}px ${NODE_PADDING_X}px`,
      }}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="delta-board-handle delta-board-handle-target"
      />
      <div className={data.editing === null ? 'delta-board-node-text' : undefined}>
        {data.editing === 'label' ? (
          <InlineText
            initial={data.draft ? '' : data.label}
            placeholder="Name"
            label="Node name"
            className="delta-board-inline delta-board-inline-label"
            style={{ ...lineStyle(LABEL_FONT), lineHeight: `${LABEL_FONT.lineHeight - 2}px` }}
            onDone={finishEdit}
          />
        ) : (
          data.labelLines.map((line, index) => (
            <div key={index} className="whitespace-pre" style={lineStyle(LABEL_FONT)}>
              {line}
            </div>
          ))
        )}
        {data.editing === 'note' ? (
          <InlineText
            initial={data.note ?? ''}
            multiline
            placeholder="Note (empty to clear)"
            label="Node note"
            className="delta-board-inline delta-board-inline-note"
            style={{ ...lineStyle(NOTE_FONT), marginTop: NOTE_GAP }}
            onDone={finishEdit}
          />
        ) : data.noteLines.length > 0 && (
          <div
            data-board-note
            className={data.removing ? undefined : 'text-fg-muted'}
            style={{ marginTop: NOTE_GAP }}
          >
            {data.noteLines.map((line, index) => (
              // A blank line has no text to give it its height. Only it is given
              // one: on the last line, it would undo the trim that centres the
              // text (see board.css).
              <div
                key={index}
                className="whitespace-pre"
                style={{
                  ...lineStyle(NOTE_FONT),
                  minHeight: line === '' ? NOTE_FONT.lineHeight : undefined,
                }}
              >
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
      {data.editing === 'note' && (
        <div className="delta-board-note-hint">Ctrl+Enter to save, Esc to cancel</div>
      )}
      {data.comments !== null && !data.removing && (
        <CommentBadgeButton
          badge={data.comments}
          open={data.commentsOpen}
          className="absolute"
          style={{ top: -BADGE_SIZE / 2, right: -BADGE_SIZE / 2 }}
          onOpen={() => openComments({ kind: 'node', id })}
          onClose={closeComments}
        />
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={!data.removing && !data.draft}
        title="Drag to another node to connect them"
        data-testid={`board-handle-${id}`}
        className="delta-board-handle delta-board-handle-source"
      />
    </div>
  );
}
