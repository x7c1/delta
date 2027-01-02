import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  useReplyToSessionDiscussionMutation,
  useStartSessionDiscussionMutation,
} from '@delta/api-client';
import type { SessionId, ThreadId } from '@delta/model';
import type { SessionDiscussion } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { useNavStore } from '../../store/navStore';
import { SendButton } from '../composer/SendButton';
import { FLOATING_CARD_CLASS } from '../transcript/floatingCard';
import { noticeText, refusalText } from './comments';
import type { BoardItem } from './items';
import {
  beginReplySend,
  enterReplyInput,
  keepReply,
  keptReply,
  leaveReplyInput,
  replyInFlight,
  replyOutcome,
  restoreRefusedReply,
  setReplyOutcome,
  staysAtReplyInput,
  subscribeKeptReplies,
  useKeptReplies,
  type ReplyOutcome,
} from './keptReplies';

const OUTCOME_LOOK: Record<ReplyOutcome['kind'], string> = {
  'not-notified': 'text-warning',
  refused: 'text-danger',
};

/**
 * The comment drawer's input: replies in the discussion `discussionId`, or,
 * with `null`, starts a new discussion on `item`, and then calls `onStarted`
 * with it, unless the input has moved meanwhile, even away and back to "New
 * discussion", which is then another discussion to start.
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
 * whatever the input is moved to before the answer comes. Until the answer
 * comes, the input of that discussion shows the text sent and takes no more;
 * the input of any other discussion, or of a new discussion once moved to
 * afresh, stays writable. Each answer acts on its own discussion alone,
 * whatever order the answers come in: it clears the input only when the input
 * has not moved since the send, and a refused text goes back to its own
 * discussion, after a blank line when that input has taken text since, so
 * that every refused text is kept. When a refused text, or any other change
 * not typed, comes into the input while it has the focus, the caret (the
 * selection) stays where it was in the text around it, shifted by what went
 * in before it, so that what the person types next lands where they were
 * typing rather than at the end.
 *
 * The not-notified warning lasts until the drawer closes on `item` or the
 * agent replies in the discussion (see `BoardCommentDrawer`); a refusal stays
 * until the next send.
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
  useKeptReplies();
  // The input's visit (see `enterReplyInput`): a new object each time it
  // moves, so that an answer can tell whether the input is still there.
  const [place, setPlace] = useState(() => ({ discussionId, visit: {} }));
  const visit = place.discussionId === discussionId ? place.visit : {};
  if (place.discussionId !== discussionId) {
    setPlace({ discussionId, visit });
  }
  useEffect(() => {
    enterReplyInput(sessionId, path, item, visit);
    return () => leaveReplyInput(sessionId, path, item, visit);
  }, [sessionId, path, item, visit]);
  useEffect(() => {
    if (focus !== null) {
      input.current?.focus();
    }
  }, [focus]);
  useKeptCaret(input, visit);
  const text = keptReply(sessionId, path, item, discussionId);
  const write = (typed: string) => keepReply(sessionId, path, item, discussionId, typed);
  const outcome = replyOutcome(sessionId, path, item, discussionId);
  const waiting = replyInFlight(sessionId, path, item, discussionId, visit);
  const sending = waiting !== null;
  const shown = waiting?.text ?? text;

  const send = () => {
    const body = text.trim();
    if (body === '' || sending || gone) {
      return;
    }
    const sentTo = discussionId;
    const conversationThreadId = openConversationThread(sessionId);
    setReplyOutcome(sessionId, path, item, sentTo, null);
    const settle = beginReplySend(sessionId, path, item, sentTo, { text, visit });
    // Not kept while it is sent: the drawer may be elsewhere when the answer comes.
    keepReply(sessionId, path, item, sentTo, '');
    const stayed = () => staysAtReplyInput(sessionId, path, item, visit);
    const answered = ({ id, agent_notice, comments }: SessionDiscussion) => {
      settle();
      if (sentTo === null && stayed()) {
        onStarted(id);
      }
      if (agent_notice.status === 'not_sent') {
        setReplyOutcome(sessionId, path, item, id, {
          kind: 'not-notified',
          text: noticeText(agent_notice),
          comments: comments.length,
        });
      } else {
        onNotified(id, comments.length - 1, noticeText(agent_notice));
      }
    };
    const refused = (error: Error) => {
      settle();
      setReplyOutcome(sessionId, path, item, sentTo, {
        kind: 'refused',
        text: refusalText(error, item),
      });
      restoreRefusedReply(sessionId, path, item, sentTo, text);
    };
    // `mutateAsync`, not `mutate`: `mutate`'s own callbacks are called for
    // the latest call alone, and sends in two discussions may overlap.
    const answer =
      sentTo === null
        ? start.mutateAsync({
            path,
            target: { kind: item.kind, id: item.id },
            body,
            conversationThreadId,
          })
        : reply.mutateAsync({ path, discussionId: sentTo, body, conversationThreadId });
    answer.then(answered, refused);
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
            value={shown}
            readOnly={sending || gone}
            onChange={(event) => write(event.target.value)}
            onKeyDown={onKeyDown}
            className="block w-full resize-none bg-transparent py-1.5 pl-0.5 pr-10 text-body text-fg focus:outline-hidden"
          />
          {!gone && (
            <SendButton
              type="button"
              aria-label={discussionId === null ? 'Post comment' : 'Post reply'}
              disabled={shown.trim() === '' || sending}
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

/** The selection of an input, as it was before its value changed. */
interface CaretBefore {
  value: string;
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
  visit: object;
}

/**
 * Keep the caret of `input` where it is when its value changes from outside
 * a keystroke while it has the focus: a controlled textarea whose value React
 * sets moves the caret to the end. Each change kept in `keptReplies` notes the
 * selection before React renders it, and once the new value is in, the
 * selection goes back, shifted by what was put in before it (see
 * `caretAfterChange`). A keystroke has changed the value itself by then, so
 * it is left alone, as is a change that came with a move of the input to
 * another discussion (another `visit`), which shows another text.
 */
function useKeptCaret(input: RefObject<HTMLTextAreaElement | null>, visit: object): void {
  const before = useRef<CaretBefore | null>(null);
  const visitNow = useRef(visit);
  useEffect(
    () =>
      subscribeKeptReplies(() => {
        const element = input.current;
        if (element === null || before.current !== null || !hasFocus(element)) {
          return;
        }
        before.current = {
          value: element.value,
          start: element.selectionStart,
          end: element.selectionEnd,
          direction: element.selectionDirection,
          visit: visitNow.current,
        };
      }),
    [input],
  );
  useLayoutEffect(() => {
    const noted = before.current;
    before.current = null;
    visitNow.current = visit;
    const element = input.current;
    if (
      noted === null ||
      element === null ||
      noted.visit !== visit ||
      element.value === noted.value ||
      !hasFocus(element)
    ) {
      return;
    }
    element.setSelectionRange(
      caretAfterChange(noted.value, element.value, noted.start),
      caretAfterChange(noted.value, element.value, noted.end),
      noted.direction,
    );
  });
}

function hasFocus(element: HTMLElement): boolean {
  return element.ownerDocument.activeElement === element;
}

/**
 * Where a caret at `position` in `before` is in `after`: the two share a
 * start and an end, and what lies between them in `before` was replaced by
 * what lies between them in `after`. A caret in the shared start stays; one
 * in the shared end shifts by how much longer the text grew; one in the
 * replaced part, or at its end when no shared end follows it, goes to where
 * the replacement begins. So a caret after trailing whitespace that the
 * change trimmed, as `restoreRefusedReply` trims it, stays after the text
 * typed rather than going to the end of the text put in.
 */
function caretAfterChange(before: string, after: string, position: number): number {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) {
    start += 1;
  }
  let end = 0;
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  if (position <= start) {
    return position;
  }
  if (end > 0 && position >= before.length - end) {
    return position + after.length - before.length;
  }
  return start;
}

/**
 * The conversation thread open in the transcript now, when it is a thread of
 * `sessionId`'s: read as the comment is sent, not when the input rendered.
 */
function openConversationThread(sessionId: SessionId): ThreadId | null {
  const { focusedSessionId, activeThreadId } = useNavStore.getState();
  return focusedSessionId === sessionId ? activeThreadId : null;
}
