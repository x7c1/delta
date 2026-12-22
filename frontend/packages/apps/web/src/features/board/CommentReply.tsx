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
 * What the input says over itself after a send that went wrong: that the
 * agent was not notified, or why the comment was refused. A send that told
 * the agent says nothing here; the comment is marked instead (see
 * `onNotified`).
 */
type Outcome = { kind: 'not-notified' | 'refused'; text: string };

const OUTCOME_LOOK: Record<Outcome['kind'], string> = {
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
 * After a send that told the agent, by the answer's `agent_notice`, it calls
 * `onNotified` with the thread, the comment's place in it, and what the
 * notice says; one that did not says so over the input, as a refused comment
 * says why (and keeps the text).
 */
export function CommentReply({
  sessionId,
  path,
  item,
  threadId,
  focus,
  onNotified,
  onEscape,
}: {
  sessionId: SessionId;
  path: string;
  item: BoardItem;
  threadId: string | null;
  /** Whether the input takes the focus when it appears. */
  focus: boolean;
  onNotified: (threadId: string, index: number, notice: string) => void;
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
      onSuccess: ({
        id,
        agent_notice,
        comments,
      }: {
        id: string;
        agent_notice: AgentNotice;
        comments: readonly unknown[];
      }) => {
        setText('');
        setStarted(id);
        if (agent_notice.status === 'not_sent') {
          setOutcome({ kind: 'not-notified', text: noticeText(agent_notice) });
        } else {
          onNotified(id, comments.length - 1, noticeText(agent_notice));
        }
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
      <textarea
        data-testid="board-comment-input"
        aria-label={target === null ? 'New comment' : 'Reply'}
        placeholder={target === null ? 'Start a thread…' : 'Reply…'}
        rows={2}
        autoFocus={focus}
        value={text}
        readOnly={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="w-full resize-none rounded-sm border border-border-default bg-surface px-2 py-1 text-secondary text-fg focus:outline-hidden"
      />
    </div>
  );
}
