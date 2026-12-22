import type { Message } from '@delta/wire-gen';

/**
 * The tag around a prompt Delta itself sends the agent about a board, such as
 * the one announcing a person's comments. Mirrors the backend's
 * `board_api/comment_notice.rs`, which writes it.
 */
const NOTICE = /^\s*<delta-board-notice>([\s\S]*?)<\/delta-board-notice>\s*$/;

/** What the notice says when it announces comments, up to how to read them. */
const NEW_COMMENTS = /^New comments on the board .+?(?=\. Read them with )/;

/** A prompt Delta sent the agent about a board. */
export interface BoardNotice {
  /** What it says, in a few words. */
  summary: string;
  /** All that the agent was told. */
  text: string;
}

/** The notice `text` is, or `null` when a person wrote it. */
export function boardNotice(text: string): BoardNotice | null {
  const told = NOTICE.exec(text)?.[1]?.trim();
  if (told === undefined) {
    return null;
  }
  return { summary: NEW_COMMENTS.exec(told)?.[0] ?? told, text: told };
}

/**
 * The notice `message` is, or `null`. Delta sends it as it sends what the
 * person writes, so the agent records it as a `role: "user"` line; the
 * conversation shows it as an aside instead, like a task notification.
 */
export function boardNoticeOf(message: Message): BoardNotice | null {
  if (message.role !== 'user') {
    return null;
  }
  const first = message.content.find((block) => block.type === 'text');
  return first === undefined ? null : boardNotice(first.text);
}
