import { memo } from 'react';
import type { Message } from '@delta/wire-gen';
import { Badge, Card, Collapsible } from '@delta/ui-kit';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import { AssistantMarkdown } from './AssistantMarkdown';
import { BoardCommentChip } from './BoardCommentChip';
import { boardCommentMarks } from './boardCommentMarks';
import { boardNoticeOf } from './boardNotice';
import { blockSummary, stringifyContent } from './blockSummary';
import {
  isTaskNotificationMessage,
  isUnknownCommandNoticeMessage,
} from './claudeFormat';
import { MessageMeta } from './MessageMeta';
import { MessageTimestamp } from './MessageTimestamp';
import { MESSAGE_BODY_ATTRIBUTE } from './TranscriptSelectionToolbar';
import {
  messageRendersNothing,
  messageRendersProse,
  type ToolPairing,
} from './toolPairs';

export interface MessageItemProps {
  message: Message;
  /**
   * The thread's tool_use ⇄ tool_result linkage. When provided, a `tool_use`
   * block renders together with its result, and a `tool_result` whose call is
   * shown elsewhere is suppressed here (it is rendered inline with that call).
   */
  pairing?: ToolPairing;
  /**
   * Whether this is the latest assistant message in the thread. Only the latest
   * assistant message renders the richer two-line meta (model + cwd/branch);
   * older ones render a single `time · info` line. Defaults to false.
   */
  isLatest?: boolean;
}

/**
 * Renders a single transcript message. The sender is conveyed by shape alone —
 * no role label: a user turn is a right-aligned rounded bubble with a tinted
 * background, while an assistant turn is plain full-width text on the canvas.
 *
 * Assistant text is Markdown-rendered; user text is rendered verbatim so
 * newlines and any Markdown-like characters the user typed are preserved as
 * plain text. Tool blocks are collapsed by default behind a one-line summary,
 * while a `thinking` block is an always-visible card — its reasoning is meant
 * to be read in the flow of the conversation, so there is nothing to click. A
 * message that renders only such cards — a tool turn, or a reasoning message a
 * provider delivers on its own — is laid out bare, without the prose bubble.
 * Text selected in the rendered blocks is what the transcript's selection
 * toolbar offers to quote into the composer or to thread from (see
 * `TranscriptSelectionToolbar`).
 *
 * Claude's transcript delivers tool results as `role: "user"` lines, so a
 * user-role message that carries no human-authored text is a tool-result
 * carrier, not a real user turn. Those render on the assistant side (left,
 * plain) so they don't masquerade as right-aligned user bubbles.
 */
// Wrapped with React.memo so a parent re-render that keeps the same props skips
// the message body work entirely. A cross-lane jump re-renders TranscriptPane
// with N messages where every prop reference is stable (the parent uses
// useCallback / useMemo to hold callback identity across unrelated state churn
// like the timeline scrub or branch-chip hover), so the default shallow compare
// is enough to bail every item that hasn't actually changed. The first cache hit
// for a destination subthread still pays the O(N) initial mount; subsequent
// updates pay O(1) per unchanged item.
export const MessageItem = memo(function MessageItem({
  message,
  pairing,
  isLatest = false,
}: MessageItemProps) {
  const timestamp = formatLocalDateTime(message.created_at, true);
  // A genuine human turn is a user-role message with author-written text. A
  // user-role message that only carries tool results (fed back to the model
  // after a tool_use) is not a human turn — render it on the assistant side.
  // Meta is never a user turn (it is harness-injected), so it is excluded here.
  const isUserTurn =
    message.role === 'user' &&
    message.content.some((block) => block.type === 'text');

  // A meta line is harness-injected (skill bodies, system reminders,
  // local-command output) recorded as `type: "user"`. It is not a human turn:
  // render it on the assistant side as a single collapsed card whose body is
  // plain pre-wrapped text — these bodies are huge and not authored prose, so
  // they are never Markdown-rendered and never a right-aligned user bubble.
  if (message.role === 'meta') {
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    const firstLine =
      text
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line !== '') ?? '';
    return (
      <article
        className="px-3 text-secondary"
        data-role={message.role}
        data-message-uuid={message.uuid}
        data-testid="message-item"
      >
        <Collapsible
          defaultOpen={false}
          summary={
            <span className="flex min-w-0 items-center gap-1.5">
              <Badge tone="neutral" className="shrink-0">meta</Badge>
              <span className="truncate text-fg-subtle">{firstLine}</span>
            </span>
          }
        >
          <pre className="whitespace-pre-wrap text-fg-muted">{text}</pre>
        </Collapsible>
        {timestamp && (
          <MessageTimestamp
            timestamp={timestamp}
            className="mt-0.5 block text-right"
          />
        )}
      </article>
    );
  }

  // A task-notification is the background-task completion the harness injects
  // as a normal `role: "user"` line (not a meta row), so it reaches here as a
  // genuine user turn — the meta-folding above does not apply. The agent's
  // reply to it is real content and stays visible; only this injected block is
  // folded. Render it presentationally like a meta card: a collapsed disclosure
  // with a one-line badge summary and a plain pre-wrapped body, never a
  // right-aligned user bubble and never Markdown-rendered. Backend role and
  // attribution are untouched.
  if (isTaskNotificationMessage(message)) {
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    return (
      <article
        className="px-3 text-secondary"
        data-role={message.role}
        data-message-uuid={message.uuid}
        data-task-notification="true"
        data-testid="message-item"
      >
        <Collapsible
          defaultOpen={false}
          summary={
            <span className="flex items-center gap-1.5">
              <Badge tone="neutral">task notification</Badge>
            </span>
          }
        >
          <pre className="whitespace-pre-wrap text-fg-muted">{text}</pre>
        </Collapsible>
        {timestamp && (
          <MessageTimestamp
            timestamp={timestamp}
            className="mt-0.5 block text-right"
          />
        )}
      </article>
    );
  }

  // What Delta itself told the agent about a board, sent as the person's
  // messages are: an aside of one line, with the whole text folded.
  const notice = boardNoticeOf(message);
  if (notice !== null) {
    return (
      <article
        className="px-3 text-secondary"
        data-role={message.role}
        data-message-uuid={message.uuid}
        data-board-notice="true"
        data-testid="message-item"
      >
        <Collapsible
          defaultOpen={false}
          summary={
            <span className="flex min-w-0 items-center gap-1.5">
              <Badge tone="neutral" className="shrink-0">board</Badge>
              <span className="truncate text-fg-subtle">{notice.summary}</span>
            </span>
          }
        >
          <pre className="whitespace-pre-wrap text-fg-muted">{notice.text}</pre>
        </Collapsible>
        {timestamp && (
          <MessageTimestamp
            timestamp={timestamp}
            className="mt-0.5 block text-right"
          />
        )}
      </article>
    );
  }

  // The unknown-command notice Claude Code writes when the user types a slash
  // command it does not recognize (e.g. `/review-pr`). The backend surfaces it
  // as a `role: "system"` line carrying `Unknown command: <command>`; it is the
  // only user-facing system row. Render it as a short, warning-toned notice —
  // not a bubble and never Markdown — so it reads as a system message, not the
  // agent's reply. The text is a single stable line, so no collapsing is needed.
  if (isUnknownCommandNoticeMessage(message)) {
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    return (
      <article
        className="px-3 text-secondary"
        data-role={message.role}
        data-message-uuid={message.uuid}
        data-testid="message-item"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge tone="warning" className="shrink-0">
            system
          </Badge>
          <span className="min-w-0 whitespace-pre-wrap text-fg-muted">
            {text}
          </span>
        </div>
        {timestamp && (
          <MessageTimestamp
            timestamp={timestamp}
            className="mt-0.5 block text-right"
          />
        )}
      </article>
    );
  }

  const renderedBlocks = message.content.map((block, index) => {
    switch (block.type) {
      case 'text':
        // User text is what the person typed, not authored Markdown.
        // Render it verbatim with preserved whitespace so single
        // newlines survive and characters like `*` stay literal.
        return message.role === 'user' ? (
          <div key={index} className="whitespace-pre-wrap text-fg">
            {block.text}
          </div>
        ) : (
          <AssistantMarkdown key={index} text={block.text} cwd={message.cwd} />
        );
      case 'thinking':
        // Claude Code records a signed reference for thinking but leaves
        // the plaintext empty in the transcript, so a thinking block
        // usually has no body. An empty card is noise — render only when
        // there is text to show.
        if (!block.thinking.trim()) {
          return null;
        }
        return (
          <Card
            key={index}
            summary={blockSummary(block)}
            testId="thinking-block"
          >
            <pre className="whitespace-pre-wrap text-fg-muted">
              {block.thinking}
            </pre>
          </Card>
        );
      case 'tool_use': {
        // A tool call renders together with its result (resolved by id via
        // the pairing): the header names the tool and shows its outcome,
        // and the body stacks the call input above the returned result.
        const result = pairing?.resultByUseId.get(block.id);
        const marks = boardCommentMarks(block, result);
        const card = (
          <Collapsible
            key={index}
            summary={
              <span className="flex items-center gap-1.5">
                <span className="font-medium text-fg-muted">
                  {block.name}
                </span>
                {result ? (
                  result.is_error ? (
                    <Badge tone="warning">error</Badge>
                  ) : (
                    <span className="text-success" aria-label="ok">
                      ✓
                    </span>
                  )
                ) : (
                  <span className="text-fg-subtle">running…</span>
                )}
              </span>
            }
          >
            <div className="space-y-2">
              <div>
                <div className="text-caption uppercase tracking-wide text-fg-subtle">
                  input
                </div>
                <pre className="whitespace-pre-wrap text-fg-muted">
                  {stringifyContent(block.input)}
                </pre>
              </div>
              {result && (
                <div>
                  <div className="text-caption uppercase tracking-wide text-fg-subtle">
                    result
                  </div>
                  <pre className="whitespace-pre-wrap text-fg-muted">
                    {stringifyContent(result.content)}
                  </pre>
                </div>
              )}
            </div>
          </Collapsible>
        );
        if (marks.length === 0) {
          return card;
        }
        // The comments the call wrote on a board, each opening its discussion.
        return (
          <div key={index} className="space-y-1.5">
            {card}
            {marks.map((mark, at) => (
              <div key={at} className="flex min-w-0">
                <BoardCommentChip sessionId={message.session_id} mark={mark} />
              </div>
            ))}
          </div>
        );
      }
      case 'tool_result':
        // A result paired to a call shown elsewhere is rendered inline with
        // that call (see 'tool_use' above), so suppress it here. Only an
        // orphan result (its call is not in view) falls through to a
        // standalone collapsible.
        if (pairing?.toolUseIds.has(block.tool_use_id)) {
          return null;
        }
        return (
          <Collapsible
            key={index}
            summary={
              <span className="flex items-center gap-1">
                {blockSummary(block)}
                {block.is_error && <Badge tone="warning">error</Badge>}
              </span>
            }
          >
            <pre className="whitespace-pre-wrap text-fg-muted">
              {stringifyContent(block.content)}
            </pre>
          </Collapsible>
        );
      case 'other':
        return (
          <Collapsible key={index} summary={blockSummary(block)}>
            <span className="text-fg-subtle">
              Unsupported content block.
            </span>
          </Collapsible>
        );
    }
  });

  // A message whose blocks all collapse to nothing — only an empty thinking
  // block, or only tool results that render inline with their calls — would
  // otherwise show as a bare timestamp. Render nothing for it. This mirrors the
  // transcript's own filter (the single source of truth is messageRendersNothing).
  if (messageRendersNothing(message, pairing)) {
    return null;
  }

  const blocks = (
    // `MESSAGE_BODY_ATTRIBUTE` marks where a selection counts as this
    // message's: the selection toolbar looks for message bodies by it.
    <div className="space-y-1.5" {...{ [MESSAGE_BODY_ATTRIBUTE]: 'true' }}>
      {renderedBlocks}
    </div>
  );

  // User: a right-aligned tinted bubble that does not span the full width.
  if (isUserTurn) {
    return (
      <article
        className="flex flex-col items-end px-3 text-body"
        data-role={message.role}
        data-message-uuid={message.uuid}
        data-testid="message-item"
      >
        <div className="max-w-[85%] rounded-lg bg-info/10 px-3 py-2 text-fg">
          {blocks}
        </div>
        {timestamp && (
          <MessageTimestamp timestamp={timestamp} className="mt-0.5" />
        )}
      </article>
    );
  }

  // The bubble is the container for prose, so it goes to a message that renders
  // prose — in a different hue from the user's bubble so the two sides are easy
  // to tell apart. A message that renders only standalone cards is machine
  // activity rather than speech and keeps those cards bare: a tool turn, a
  // tool-result carrier, or a reasoning message a provider delivers on its own.
  // Asking about the rendered *shape* (see `messageRendersProse`) rather than
  // listing the block types that happen to render as cards today is what keeps
  // the next such kind from silently landing in a bubble, which would nest a box
  // inside a box.
  const inBubble = messageRendersProse(message, pairing);
  return (
    <article
      className="px-3 text-body"
      data-role={message.role}
      data-message-uuid={message.uuid}
      data-testid="message-item"
    >
      {inBubble ? (
        <div
          className="rounded-lg bg-surface-elevated px-3 py-2 text-fg"
          data-prose-bubble="true"
        >
          {blocks}
        </div>
      ) : (
        blocks
      )}
      <MessageMeta message={message} timestamp={timestamp} isLatest={isLatest} />
    </article>
  );
});
