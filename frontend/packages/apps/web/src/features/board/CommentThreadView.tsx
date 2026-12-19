import { useEffect } from 'react';
import {
  useMarkSessionCommentThreadReadMutation,
  useSessionCommentThreadQuery,
} from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Comment, SessionCommentThreadEntry } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';

/** When a comment was written, in the reader's locale, to the minute. */
function writtenAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}

/** One comment: who wrote it — the person or the agent — when, and its text. */
function CommentView({ comment }: { comment: Comment }) {
  const agent = comment.author === 'agent';
  return (
    <li
      data-testid="board-comment"
      data-author={comment.author}
      className={`rounded-sm border-l-2 px-2 py-1 ${agent ? 'border-accent bg-accent/5' : 'border-border-strong'}`}
    >
      <p className="flex items-baseline gap-2 text-caption">
        <span className={`font-medium ${agent ? 'text-accent' : 'text-fg'}`}>
          {agent ? 'Agent' : 'You'}
        </span>
        <time dateTime={comment.written_at} className="text-fg-subtle">
          {writtenAt(comment.written_at)}
        </time>
      </p>
      <p className="whitespace-pre-wrap break-words text-secondary text-fg">{comment.body}</p>
    </li>
  );
}

/**
 * One thread in the comment drawer, its comments oldest first, read through
 * TanStack Query (and so refetched on `board_comments_changed`). Shown, it
 * marks itself read whenever it holds an agent's comment the person has not
 * read, so a reply that arrives while it is open counts as read too.
 *
 * With `onChoose`, the thread is one of several on its node or edge, and the
 * reply input writes in the `chosen` one: it says which, and choosing another
 * is a button in its header.
 */
export function CommentThreadView({
  sessionId,
  path,
  entry,
  chosen,
  onChoose,
}: {
  sessionId: SessionId;
  path: string;
  entry: SessionCommentThreadEntry;
  chosen: boolean;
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
        <ol className="flex flex-col gap-1">
          {thread.data.comments.map((comment, index) => (
            <CommentView key={index} comment={comment} />
          ))}
        </ol>
      )}
    </section>
  );
}
