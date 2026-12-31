import type { ThreadId } from '@delta/model';
import type { Thread } from '@delta/wire-gen';
import { FoldableQuote } from './FoldableQuote';
import { MESSAGE_BLOCK_PADDING } from './messageSpacing';

interface ThreadQuoteProps {
  /** The thread shown. */
  thread: Thread;
  /** Jump to a message in a thread (see `useMessageJump`). */
  onJump: (threadId: ThreadId, uuid: string) => void;
}

/**
 * The passage a thread was branched from, above its first message: the quote
 * the person selected (folded when long), and a link to the message it was
 * taken from in the parent thread. It sits in the conversation's flow, so it
 * scrolls away with the messages rather than staying pinned.
 *
 * Renders nothing for a thread without a quote — the main thread, a branch
 * made without a selection, or one whose opening send is no longer recorded.
 * The link is left out when the thread does not know where it branched from.
 */
export function ThreadQuote({ thread, onJump }: ThreadQuoteProps) {
  const quote = thread.locator_quote;
  if (quote === null) {
    return null;
  }
  const parentThreadId = thread.parent_thread_id;
  const rootUuid = thread.root_message_uuid;
  return (
    <div className={`${MESSAGE_BLOCK_PADDING} px-3`} data-testid="thread-quote">
      <figure className="flex flex-col gap-1 rounded-sm border-l-2 border-accent/50 bg-accent/5 px-3 py-2 text-secondary">
        <figcaption className="flex items-center justify-between gap-2 text-caption text-fg-subtle">
          <span>Branched from the selected text</span>
          {parentThreadId !== null && rootUuid !== null && (
            <button
              type="button"
              className="underline hover:text-fg"
              onClick={() => onJump(parentThreadId, rootUuid)}
            >
              Go to the message
            </button>
          )}
        </figcaption>
        <blockquote>
          <FoldableQuote
            quote={quote}
            className="italic text-fg-muted"
            data-testid="thread-quote-text"
          />
        </blockquote>
      </figure>
    </div>
  );
}
