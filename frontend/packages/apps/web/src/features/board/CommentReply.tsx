import { useState, type KeyboardEvent } from 'react';
import {
  useReplyToSessionCommentThreadMutation,
  useStartSessionCommentThreadMutation,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { AgentNotice } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { noticeText } from './comments';
import type { BoardItem } from './useBoardEditor';

/**
 * What the input says under itself after a send: that the agent was notified,
 * that it was not, or why the comment was refused.
 */
type Outcome = { kind: 'notified' | 'not-notified' | 'refused'; text: string };

const OUTCOME_LOOK: Record<Outcome['kind'], string> = {
  notified: 'text-fg-muted',
  'not-notified': 'text-warning',
  refused: 'text-danger',
};

/**
 * The comment drawer's input: replies in the thread `threadId`, or, with
 * `null`, starts a thread on `item` (and replies in that one after).
 * Ctrl+Enter (Cmd+Enter on a Mac) sends and Enter adds a line, as in the
 * composer and the node's Note field; no key sends while an input method is
 * composing. Escape closes the drawer (`onEscape`). No key typed here reaches
 * the board, so Ctrl+Z undoes the typing, not an edit of the board, and
 * Delete deletes a character, not the selection.
 *
 * After a send it says whether the agent was notified, from the answer's
 * `agent_notice`; a refused comment says why and keeps the text.
 */
export function CommentReply({
  sessionId,
  path,
  item,
  threadId,
  onEscape,
}: {
  sessionId: SessionId;
  path: string;
  item: BoardItem;
  threadId: string | null;
  onEscape: () => void;
}) {
  const client = useApiClient();
  const start = useStartSessionCommentThreadMutation(client, sessionId);
  const reply = useReplyToSessionCommentThreadMutation(client, sessionId);
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The thread this input started, until the list read again names it.
  const [started, setStarted] = useState<string | null>(null);
  const target = threadId ?? started;
  const sending = start.isPending || reply.isPending;

  const send = () => {
    const body = text.trim();
    if (body === '' || sending) {
      return;
    }
    setOutcome(null);
    const handlers = {
      onSuccess: ({ id, agent_notice }: { id: string; agent_notice: AgentNotice }) => {
        setText('');
        setStarted(id);
        setOutcome({
          kind: agent_notice.status === 'not_sent' ? 'not-notified' : 'notified',
          text: noticeText(agent_notice),
        });
      },
      onError: (error: Error) => setOutcome({ kind: 'refused', text: error.message }),
    };
    if (target === null) {
      start.mutate({ path, target: { kind: item.kind, id: item.id }, body }, handlers);
    } else {
      reply.mutate({ path, threadId: target, body }, handlers);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send();
    }
  };

  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-border-default px-3 py-2">
      <textarea
        data-testid="board-comment-input"
        aria-label={target === null ? 'New comment' : 'Reply'}
        placeholder={
          target === null
            ? 'Start a thread… (Ctrl+Enter to send)'
            : 'Reply… (Ctrl+Enter to send)'
        }
        rows={2}
        autoFocus
        value={text}
        readOnly={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="w-full resize-none rounded-sm border border-border-default bg-surface px-2 py-1 text-secondary text-fg focus:border-accent-hover focus:outline-hidden"
      />
      {outcome !== null && (
        <p
          role={outcome.kind === 'refused' ? 'alert' : 'status'}
          data-testid="board-comment-outcome"
          data-outcome={outcome.kind}
          className={`text-caption ${OUTCOME_LOOK[outcome.kind]}`}
        >
          {outcome.text}
        </p>
      )}
    </div>
  );
}
