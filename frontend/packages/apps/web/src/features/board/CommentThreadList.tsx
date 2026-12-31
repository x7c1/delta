import { useEffect, useRef } from 'react';
import { useSessionCommentThreadQuery } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { SessionCommentThreadEntry } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';

const UNREAD = 'Unread reply from the agent';

/**
 * The threads on one item in the comment drawer, one row each in the order
 * given (the server's: those awaiting the agent's reply first). A row shows
 * the start of the thread's first comment, its number of comments, when its
 * last comment was written, and a mark when it holds a comment by the agent
 * the person has not read. Activating a row opens its thread (`onOpen`).
 *
 * Showing the list marks nothing read: it reads each thread's comments only
 * for the start of its first one.
 *
 * Each new `focus` object puts the focus on the first row.
 */
export function CommentThreadList({
  sessionId,
  path,
  threads,
  focus,
  onOpen,
}: {
  sessionId: SessionId;
  path: string;
  threads: readonly SessionCommentThreadEntry[];
  focus: object | null;
  onOpen: (threadId: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (focus !== null) {
      list.current?.querySelector('button')?.focus();
    }
  }, [focus]);
  return (
    <ul ref={list} aria-label="Threads" className="flex flex-col gap-1">
      {threads.map((entry) => (
        <li key={entry.id}>
          <ThreadRow sessionId={sessionId} path={path} entry={entry} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

function ThreadRow({
  sessionId,
  path,
  entry,
  onOpen,
}: {
  sessionId: SessionId;
  path: string;
  entry: SessionCommentThreadEntry;
  onOpen: (threadId: string) => void;
}) {
  const client = useApiClient();
  const thread = useSessionCommentThreadQuery(client, sessionId, path, entry.id);
  const first = thread.data?.comments[0]?.body.replace(/\s+/g, ' ').trim();
  const time = formatLocalDateTime(entry.last_written_at, true);
  return (
    <button
      type="button"
      data-testid="board-comment-thread-row"
      data-thread={entry.id}
      onClick={() => onOpen(entry.id)}
      className="flex w-full flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-surface-elevated-hover"
    >
      <span className="flex w-full items-center gap-1.5">
        <span data-thread-start className="min-w-0 flex-1 truncate text-body text-fg">
          {thread.isError
            ? thread.error.message
            : first === undefined
              ? 'Loading the comments…'
              : first}
        </span>
        {entry.unread && (
          <span
            role="img"
            aria-label={UNREAD}
            title={UNREAD}
            data-unread
            className="size-2 shrink-0 rounded-full bg-accent"
          />
        )}
      </span>
      <span className="flex items-center gap-1.5 text-caption text-fg-subtle">
        <span data-thread-count>
          {entry.comments} comment{entry.comments === 1 ? '' : 's'}
        </span>
        {time !== null && (
          <>
            <span aria-hidden>·</span>
            <time data-thread-last dateTime={entry.last_written_at}>
              {time}
            </time>
          </>
        )}
      </span>
    </button>
  );
}
