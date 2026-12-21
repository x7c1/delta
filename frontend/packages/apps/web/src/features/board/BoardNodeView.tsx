import { useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { BADGE_SIZE, CommentBadgeButton } from './CommentBadge';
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
  /** Whether the node is a draft, not written yet (see `withDraft`). */
  draft: boolean;
  /** Which of its texts is open in an input, if any. */
  editing: 'label' | 'note' | null;
  /**
   * Its comment badge, when it has threads or the comment drawer is open on
   * it (see `NO_THREADS_BADGE`).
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
 * the accent colour, and the selected node with its own border in the accent
 * (see board.css). While its label is being edited, an input takes the
 * label's place inside the box, in the label's type, and the box keeps its
 * laid-out size: a longer name scrolls inside the input. Its note is edited in
 * a larger field that opens under the box.
 *
 * A node with comment threads shows their badge centred on its top right
 * corner (see `CommentBadgeButton`), which opens the comment drawer on it;
 * while the drawer is open on the node, the badge is drawn in the foreground
 * colour, and is there even when the node has no thread yet.
 *
 * Its label and note are centred in the box by their glyphs (see board.css).
 */
export function BoardNodeView({ id, data }: NodeProps<BoardFlowNode>) {
  const { finishEdit, openComments } = useContext(EditActionsContext);
  const look = data.removing
    ? 'delta-board-node-removing'
    : `border-border-strong bg-surface-elevated text-fg shadow-sm${data.changed ? ' delta-board-changed' : ''}${data.selected ? ' delta-board-selected' : ''}${data.draft ? ' delta-board-draft' : ''}`;
  return (
    <div
      data-testid={data.removing ? 'board-node-removing' : 'board-node'}
      data-changed={data.changed || undefined}
      data-selected={data.selected || undefined}
      data-draft={data.draft || undefined}
      className={`delta-board-node box-border flex h-full w-full flex-col justify-center rounded-sm ${look}`}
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
      <div className={data.editing === 'label' ? undefined : 'delta-board-node-text'}>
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
      </div>
      {data.editing === 'note' && (
        <div className="delta-board-note-editor">
          <InlineText
            initial={data.note ?? ''}
            multiline
            placeholder="Note (empty to clear)"
            label="Node note"
            className="delta-board-inline delta-board-inline-note"
            onDone={finishEdit}
          />
          <div className="delta-board-note-hint">Ctrl+Enter to save, Esc to cancel</div>
        </div>
      )}
      {data.comments !== null && !data.removing && (
        <CommentBadgeButton
          badge={data.comments}
          open={data.commentsOpen}
          className="absolute"
          style={{ top: -BADGE_SIZE / 2, right: -BADGE_SIZE / 2 }}
          onOpen={() => openComments({ kind: 'node', id })}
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
