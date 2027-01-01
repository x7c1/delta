import { useEffect, useRef, useState } from 'react';
import {
  useMarkSessionDiscussionReadMutation,
  useSessionDiscussionQuery,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Comment, SessionDiscussionEntry } from '@delta/wire-gen';
import { CheckIcon } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import { REVEAL_RING_MS } from '../../utils/revealRing';
import { AssistantMarkdown } from '../transcript/AssistantMarkdown';
import { MessageTimestamp } from '../transcript/MessageTimestamp';
import { MESSAGE_BLOCK_PADDING } from '../transcript/messageSpacing';
import { ClockIcon } from './BoardIcons';
import { isDiscussionGone } from './comments';
import { KIND_NAMES, type BoardItem } from './items';
import type { CommentReveal } from './useBoardComments';

/**
 * The comment of a discussion the agent was told of from the drawer: its place
 * in the discussion, and what the notice said.
 */
export interface Notified {
  index: number;
  notice: string;
}

/**
 * What a comment of the person's that awaits the agent's reply is marked
 * with: that the agent was told of it from here (with what the notice said),
 * or only that it awaits the reply.
 */
export type CommentMark = { kind: 'notified'; notice: string } | { kind: 'awaiting' };

const AWAITING = "Awaiting the agent's reply";

/**
 * One comment: its text in a rounded bubble, in the conversation pane's
 * colours — the person's tinted, the agent's in the elevated surface — with
 * the time it was written under the bubble, at its right. Both sides keep to
 * the left, unlike the conversation pane, and the person's is indented, as
 * the conversation pane sets the person's apart on the right. Who wrote it is told by the
 * bubble, and named only to assistive technology. The agent's text is
 * Markdown, rendered as its messages are in the conversation pane
 * (`AssistantMarkdown`); the person's is shown as typed, line breaks kept.
 * The time matches the
 * conversation pane's message timestamps, to the second, because the reader
 * compares the two panes' times side by side. Comments are spaced
 * as the conversation pane's messages are, each time nearer its own bubble than
 * the next one (see `TranscriptMessageBlock`).
 *
 * A comment awaiting the agent's reply has a mark left of its time (`mark`):
 * a check once the agent was told of it from here, a clock otherwise. Each
 * names itself in its tooltip.
 *
 * Asked for from outside the pane (`reveal`, each new object asking again), it
 * is handed to `onReveal` to be scrolled to, and ringed in the accent colour for
 * {@link REVEAL_RING_MS}.
 */
export function CommentView({
  comment,
  mark = null,
  reveal = null,
  onReveal,
}: {
  comment: Comment;
  mark?: CommentMark | null;
  reveal?: CommentReveal | null;
  onReveal?: (comment: HTMLElement) => void;
}) {
  const element = useRef<HTMLLIElement>(null);
  const [ringed, setRinged] = useState(false);
  useEffect(() => {
    if (reveal === null || element.current === null) {
      return undefined;
    }
    onReveal?.(element.current);
    setRinged(true);
    const timer = setTimeout(() => setRinged(false), REVEAL_RING_MS);
    return () => {
      clearTimeout(timer);
      setRinged(false);
    };
  }, [reveal, onReveal]);
  const agent = comment.author === 'agent';
  const time = formatLocalDateTime(comment.written_at, true);
  return (
    <li
      ref={element}
      data-testid="board-comment"
      data-author={comment.author}
      data-revealed={ringed || undefined}
      className={`${MESSAGE_BLOCK_PADDING} ${agent ? '' : 'ml-8'}`}
    >
      <div
        className={`rounded-lg px-3 py-2 ${agent ? 'bg-surface-elevated' : 'bg-info/10'} ${ringed ? 'ring-2 ring-accent' : ''}`}
      >
        <span className="sr-only">{agent ? 'Agent' : 'You'}</span>
        {agent ? (
          <div data-comment-body className="text-body">
            <AssistantMarkdown text={comment.body} />
          </div>
        ) : (
          <p data-comment-body className="whitespace-pre-wrap break-words text-body text-fg">
            {comment.body}
          </p>
        )}
      </div>
      {(time !== null || mark !== null) && (
        <div className="mt-0.5 flex items-center justify-end gap-1 text-fg-subtle">
          {mark !== null && <MarkIcon mark={mark} />}
          {time !== null && (
            <time className="flex" dateTime={comment.written_at}>
              <MessageTimestamp timestamp={time} />
            </time>
          )}
        </div>
      )}
    </li>
  );
}

function MarkIcon({ mark }: { mark: CommentMark }) {
  const label = mark.kind === 'notified' ? mark.notice : AWAITING;
  return (
    <span role="img" aria-label={label} title={label} data-mark={mark.kind} className="inline-flex">
      {mark.kind === 'notified' ? (
        <CheckIcon size={14} />
      ) : (
        <ClockIcon size={14} />
      )}
    </span>
  );
}

/**
 * The discussion open in the comment drawer, its comments oldest first, read
 * through TanStack Query (and so refetched on `board_comments_changed`). Shown,
 * it marks itself read whenever its entry in the board's list (`entry`) says
 * it holds an agent's comment the person has not read, so a reply that arrives
 * while it is open counts as read too. A discussion just started may not be in
 * the list yet (`entry` is `undefined`): it holds the person's comment alone.
 *
 * While it awaits the agent's reply, its last comment is marked (see
 * `CommentView`): as told to the agent when `notified` names that comment.
 *
 * Read when what it is about (`item`) is no longer on the board, the server
 * answers `404 discussion_not_found`: it then says so in place of its
 * comments rather than showing the server's error. Any other error is shown
 * as the server gives it.
 */
export function DiscussionView({
  sessionId,
  path,
  item,
  discussionId,
  entry,
  notified = null,
  reveal = null,
  onReveal,
}: {
  sessionId: SessionId;
  path: string;
  /** What the discussion is about. */
  item: BoardItem;
  discussionId: string;
  /** The discussion's entry in the board's list, once the list names it. */
  entry: SessionDiscussionEntry | undefined;
  /** The comment the agent was last told of from the drawer, if any. */
  notified?: Notified | null;
  /** What asked for one of its comments from outside the pane, or `null`. */
  reveal?: CommentReveal | null;
  /** Scrolls to the comment asked for. */
  onReveal?: (comment: HTMLElement) => void;
}) {
  const client = useApiClient();
  const discussion = useSessionDiscussionQuery(client, sessionId, path, discussionId);
  const { mutate: markRead } = useMarkSessionDiscussionReadMutation(client, sessionId);
  const unread = entry?.unread ?? false;
  const count = entry?.comments;
  useEffect(() => {
    if (unread) {
      markRead({ path, discussionId });
    }
  }, [unread, count, path, discussionId, markRead]);
  const awaiting = entry?.awaiting_reply ?? discussion.data?.awaiting_reply ?? false;

  return (
    <section
      data-testid="board-discussion"
      data-discussion={discussionId}
      className="flex flex-col gap-1 p-1.5"
    >
      {discussion.isError && isDiscussionGone(discussion.error) ? (
        <p data-testid="board-discussion-gone" className="text-caption text-fg-subtle">
          This {KIND_NAMES[item.kind].toLowerCase()} is no longer on the board, so its comments
          cannot be shown.
        </p>
      ) : discussion.isError ? (
        <p className="text-caption text-danger">{discussion.error.message}</p>
      ) : discussion.data === undefined ? (
        <p className="text-caption text-fg-subtle">Loading the comments…</p>
      ) : (
        <ol className="flex flex-col">
          {discussion.data.comments.map((comment, index, all) => (
            <CommentView
              key={index}
              comment={comment}
              reveal={reveal?.comment?.index === index ? reveal : null}
              onReveal={onReveal}
              mark={
                awaiting && index === all.length - 1 && comment.author === 'person'
                  ? notified?.index === index
                    ? { kind: 'notified', notice: notified.notice }
                    : { kind: 'awaiting' }
                  : null
              }
            />
          ))}
        </ol>
      )}
    </section>
  );
}
