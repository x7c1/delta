import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  useReplyToSessionDiscussionMutation,
  useStartSessionDiscussionMutation,
} from '@delta/api-client';
import type { SessionId, ThreadId } from '@delta/model';
import type { AgentNotice } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { useNavStore } from '../../store/navStore';
import { SendButton } from '../composer/SendButton';
import { FLOATING_CARD_CLASS } from '../transcript/floatingCard';
import { noticeText, refusalText } from './comments';
import type { BoardItem } from './items';
import { keepReply, keptReply } from './keptReplies';

/**
 * What the input says over itself after a send that went wrong: that the
 * agent was not notified, or why the comment was refused. A send that told
 * the agent says nothing here; the comment is marked instead (see
 * `onNotified`). It belongs to the discussion the send was in (`discussionId`;
 * `null` for a new discussion that was refused), and is shown only while the
 * input writes there.
 */
type Outcome = { discussionId: string | null; kind: 'not-notified' | 'refused'; text: string };

const OUTCOME_LOOK: Record<Outcome['kind'], string> = {
  'not-notified': 'text-warning',
  refused: 'text-danger',
};

/**
 * The comment drawer's input: replies in the discussion `discussionId`, or,
 * with `null`, starts a new discussion on `item`, and then calls `onStarted`
 * with it, unless the input has been moved to another discussion meanwhile.
 * The button or Ctrl+Enter (Cmd+Enter on a Mac) sends and Enter adds a line,
 * as in the composer; no key sends while an input method is composing. Escape closes the drawer (`onEscape`). No key typed here reaches
 * the board, so Ctrl+Z undoes the typing, not an edit of the board, and
 * Delete deletes a character, not the selection.
 *
 * After a send that told the agent, by the answer's `agent_notice`, it calls
 * `onNotified` with the discussion, the comment's place in it, and what the
 * notice says; one that did not says so over the input, as a refused comment
 * says why (and keeps the text).
 *
 * Text not sent is kept for each discussion of `item`, and for a new discussion
 * on it (see `keptReplies`), and is there again when the input comes back to
 * it. A send goes to the discussion the input writes in when it is made,
 * whatever the input is moved to before the answer comes.
 *
 * A send names the conversation thread open in the transcript when it is
 * made, so the agent's notice of the comment lands where the person is
 * working, as a composer send does; with no thread open for the session, it
 * names none and the notice goes to the session's main thread.
 *
 * With `gone`, `item` is no longer on the board: the text stays in view, to
 * be selected and copied, but cannot be changed or sent.
 */
export function CommentReply({
  sessionId,
  path,
  item,
  gone = false,
  discussionId,
  focus,
  onStarted,
  onNotified,
  onEscape,
}: {
  sessionId: SessionId;
  path: string;
  item: BoardItem;
  gone?: boolean;
  /** The discussion it replies in, or `null` to start one. */
  discussionId: string | null;
  /** Each new object puts the focus in the input; `null` leaves it where it is. */
  focus: object | null;
  onStarted: (discussionId: string) => void;
  onNotified: (discussionId: string, index: number, notice: string) => void;
  onEscape: () => void;
}) {
  const client = useApiClient();
  const start = useStartSessionDiscussionMutation(client, sessionId);
  const reply = useReplyToSessionDiscussionMutation(client, sessionId);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => keptReply(sessionId, path, item, discussionId));
  // The discussion the text is of: moved to another, the input shows what is
  // kept there.
  const [place, setPlace] = useState(discussionId);
  if (place !== discussionId) {
    setPlace(discussionId);
    setText(keptReply(sessionId, path, item, discussionId));
  }
  // Where the input writes now, for an answer that comes after it has moved.
  const current = useRef(discussionId);
  useEffect(() => {
    current.current = discussionId;
  }, [discussionId]);
  const write = (typed: string) => {
    setText(typed);
    keepReply(sessionId, path, item, discussionId, typed);
  };
  useEffect(() => {
    if (focus !== null) {
      input.current?.focus();
    }
  }, [focus]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const sending = start.isPending || reply.isPending;

  const send = () => {
    const body = text.trim();
    if (body === '' || sending || gone) {
      return;
    }
    const sentTo = discussionId;
    const conversationThreadId = openConversationThread(sessionId);
    setOutcome(null);
    // Not kept while it is sent: the drawer may be elsewhere when the answer comes.
    keepReply(sessionId, path, item, sentTo, '');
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
        if (current.current === sentTo) {
          setText('');
        }
        if (agent_notice.status === 'not_sent') {
          setOutcome({ discussionId: id, kind: 'not-notified', text: noticeText(agent_notice) });
        } else {
          onNotified(id, comments.length - 1, noticeText(agent_notice));
        }
        if (sentTo === null && current.current === null) {
          onStarted(id);
        }
      },
      onError: (error: Error) => {
        keepReply(sessionId, path, item, sentTo, text);
        setOutcome({ discussionId: sentTo, kind: 'refused', text: refusalText(error, item) });
      },
    };
    if (sentTo === null) {
      start.mutate(
        { path, target: { kind: item.kind, id: item.id }, body, conversationThreadId },
        handlers,
      );
    } else {
      reply.mutate({ path, discussionId: sentTo, body, conversationThreadId }, handlers);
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
    <div className="flex shrink-0 flex-col gap-1 px-3 pt-1 pb-overlay-inset">
      {outcome !== null && outcome.discussionId === discussionId && (
        <p
          role={outcome.kind === 'refused' ? 'alert' : 'status'}
          data-testid="board-comment-outcome"
          data-outcome={outcome.kind}
          className={`text-caption ${OUTCOME_LOOK[outcome.kind]}`}
        >
          {outcome.text}
        </p>
      )}
      {/* The composer's card again, with its paddings, line height and inset
          from the pane's bottom edge: while both are empty, the two line up
          side by side, top and bottom. */}
      <div data-testid="board-comment-card" className={`${FLOATING_CARD_CLASS} px-3 py-2`}>
        <div className="relative">
          <textarea
            ref={input}
            data-testid="board-comment-input"
            aria-label={discussionId === null ? 'New comment' : 'Reply'}
            placeholder={discussionId === null ? 'Start a discussion…' : 'Reply…'}
            rows={2}
            value={text}
            readOnly={sending || gone}
            onChange={(event) => write(event.target.value)}
            onKeyDown={onKeyDown}
            className="block w-full resize-none bg-transparent py-1.5 pl-0.5 pr-10 text-body text-fg focus:outline-hidden"
          />
          {!gone && (
            <SendButton
              type="button"
              aria-label={discussionId === null ? 'Post comment' : 'Post reply'}
              disabled={text.trim() === '' || sending}
              onClick={() => {
                send();
                // The button is disabled once the text is sent, which would
                // drop the focus out of the drawer.
                input.current?.focus();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The conversation thread open in the transcript now, when it is a thread of
 * `sessionId`'s: read as the comment is sent, not when the input rendered.
 */
function openConversationThread(sessionId: SessionId): ThreadId | null {
  const { focusedSessionId, activeThreadId } = useNavStore.getState();
  return focusedSessionId === sessionId ? activeThreadId : null;
}
