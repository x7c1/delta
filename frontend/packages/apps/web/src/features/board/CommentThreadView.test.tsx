import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import { CommentView } from './CommentThreadView';

afterEach(cleanup);

describe('CommentView', () => {
  it('shows the text in a bubble, the time to the second under it at the right', () => {
    const writtenAt = '2026-12-21T06:04:05Z';
    render(
      <ol>
        <CommentView comment={{ author: 'agent', written_at: writtenAt, body: 'Done.' }} />
      </ol>,
    );
    const expected = formatLocalDateTime(writtenAt, true);
    expect(expected).not.toBeNull();
    const shown = screen.getByText(expected!);
    expect(shown).toHaveClass('font-mono', 'text-code', 'tabular-nums');
    const time = shown.closest('time');
    expect(time).toHaveAttribute('dateTime', writtenAt);
    const comment = screen.getByTestId('board-comment');
    expect(comment.lastElementChild).toContainElement(time);
    expect(comment.lastElementChild).toHaveClass('justify-end');
    expect(screen.getByText('Done.').parentElement).not.toContainElement(time);
    expect(screen.getByText('Done.')).toBeInTheDocument();
    // The agent's bubble is not indented, its author named only to assistive technology.
    expect(comment).not.toHaveClass('ml-8');
    expect(screen.getByText('Agent')).toHaveClass('sr-only');
  });

  it('marks a comment left of its time: notified with a check, awaiting with a clock', () => {
    const comment = { author: 'person', written_at: '2026-12-21T06:04:05Z', body: 'Why?' } as const;
    const { rerender } = render(
      <ol>
        <CommentView comment={comment} mark={{ kind: 'notified', notice: 'The agent was notified.' }} />
      </ol>,
    );
    const notified = screen.getByRole('img', { name: 'The agent was notified.' });
    expect(notified).toHaveAttribute('title', 'The agent was notified.');
    expect(notified.querySelector('[data-icon="check"]')).not.toBeNull();
    expect(notified.nextElementSibling?.tagName).toBe('TIME');

    rerender(
      <ol>
        <CommentView comment={comment} mark={{ kind: 'awaiting' }} />
      </ol>,
    );
    const awaiting = screen.getByRole('img', { name: "Awaiting the agent's reply" });
    expect(awaiting.querySelector('[data-icon="clock"]')).not.toBeNull();
  });

  it('shows no time when written_at cannot be parsed', () => {
    render(
      <ol>
        <CommentView comment={{ author: 'person', written_at: 'not a time', body: 'Why?' }} />
      </ol>,
    );
    expect(screen.getByTestId('board-comment').querySelector('time')).toBeNull();
    expect(screen.getByText('You')).toHaveClass('sr-only');
    // The person's is indented.
    expect(screen.getByTestId('board-comment')).toHaveClass('ml-8');
    expect(screen.getByText('Why?')).toBeInTheDocument();
  });

  it("renders the agent's text as Markdown, as the conversation pane does", () => {
    render(
      <ol>
        <CommentView
          comment={{
            author: 'agent',
            written_at: '2026-12-21T06:04:05Z',
            body: 'It is **bold**:\n\n- one\n- `two`',
          }}
        />
      </ol>,
    );
    const body = screen.getByTestId('board-comment').querySelector('[data-comment-body]');
    expect(body).not.toBeNull();
    expect(body!.querySelector('strong')).toHaveTextContent('bold');
    expect(body!.querySelectorAll('li')).toHaveLength(2);
    expect(body!.querySelector('code')).toHaveTextContent('two');
    expect(body!.textContent).not.toContain('*');
    expect(body!.textContent).not.toContain('`');
  });

  it("keeps the person's text as typed: its asterisks and line breaks", () => {
    const typed = 'Is this **bold**?\nNot here.';
    render(
      <ol>
        <CommentView comment={{ author: 'person', written_at: '2026-12-21T06:04:05Z', body: typed }} />
      </ol>,
    );
    const body = screen.getByTestId('board-comment').querySelector('[data-comment-body]');
    expect(body).not.toBeNull();
    expect(body!.textContent).toBe(typed);
    expect(body!.querySelector('strong')).toBeNull();
    expect(body).toHaveClass('whitespace-pre-wrap');
  });
});
