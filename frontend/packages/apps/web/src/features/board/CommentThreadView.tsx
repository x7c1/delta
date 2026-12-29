import { useEffect, useRef, useState } from 'react';
import {
  useMarkSessionCommentThreadReadMutation,
  useSessionCommentThreadQuery,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Comment, SessionCommentThreadEntry } from '@delta/wire-gen';
import { CheckIcon } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import { REVEAL_RING_MS } from '../../utils/revealRing';
import { AssistantMarkdown } from '../transcript/AssistantMarkdown';
import { MessageTimestamp } from '../transcript/MessageTimestamp';
import { MESSAGE_BLOCK_PADDING } from '../transcript/messageSpacing';
import { ClockIcon } from './BoardIcons';
import type { CommentReveal } from './useBoardComments';

/**
 * The comment of a thread the agent was told of from the drawer: its place in
 * the thread, and what the notice said.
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
 * One thread in the comment drawer, its comments oldest first, read through
 * TanStack Query (and so refetched on `board_comments_changed`). Shown, it
 * marks itself read whenever it holds an agent's comment the person has not
 * read, so a reply that arrives while it is open counts as read too.
 *
 * While it awaits the agent's reply, its last comment is marked (see
 * `CommentView`): as told to the agent when `notified` names that comment.
 *
 * With `onChoose`, the thread is one of several on its item, and the
 * reply input writes in the `chosen` one: it says which, and choosing another
 * is a button in its header.
 */
export function CommentThreadView({
  sessionId,
  path,
  entry,
  chosen,
  notified = null,
  reveal = null,
  onReveal,
  onChoose,
}: {
  sessionId: SessionId;
  path: string;
  entry: SessionCommentThreadEntry;
  chosen: boolean;
  /** The comment the agent was last told of from the drawer, if any. */
  notified?: Notified | null;
  /** What asked for one of its comments from outside the pane, or `null`. */
  reveal?: CommentReveal | null;
  /** Scrolls to the comment asked for. */
  onReveal?: (comment: HTMLElement) => void;
  onChoose: (() => void) | null;
}) {
  const client = useApiClient();
  const thread = useSessionCommentThreadQuery(client, sessionId, path, entry.id);
  const { mutate: markRead } = useMarkSessionCommentThreadReadMutation(client, sessionId);
  const { unread, id, comments } = entry;
  useEffect(() => {
    if (unread) {
      markRead({ path, threadId: id });
    }
  }, [unread, comments, path, id, markRead]);

  return (
    <section
      data-testid="board-comment-thread"
      data-thread={entry.id}
      data-chosen={(onChoose !== null && chosen) || undefined}
      className={`flex flex-col gap-1 rounded-md p-1.5 ${onChoose !== null && chosen ? 'bg-surface-sunken' : ''}`}
    >
      {onChoose !== null && (
        <div className="flex justify-end">
          <button
            type="button"
            aria-pressed={chosen}
            onClick={onChoose}
            className="rounded-sm px-1.5 py-0.5 text-caption text-fg-muted transition-colors hover:bg-surface-elevated-hover hover:text-fg aria-pressed:text-accent"
          >
            {chosen ? 'Replying here' : 'Reply here'}
          </button>
        </div>
      )}
      {thread.isError ? (
        <p className="text-caption text-danger">{thread.error.message}</p>
      ) : thread.data === undefined ? (
        <p className="text-caption text-fg-subtle">Loading the comments…</p>
      ) : (
        <ol className="flex flex-col">
          {thread.data.comments.map((comment, index, all) => (
            <CommentView
              key={index}
              comment={comment}
              reveal={reveal?.comment?.index === index ? reveal : null}
              onReveal={onReveal}
              mark={
                entry.awaiting_reply && index === all.length - 1 && comment.author === 'person'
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
