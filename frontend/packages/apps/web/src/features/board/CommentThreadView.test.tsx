import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import { CommentView } from './CommentThreadView';

afterEach(cleanup);

describe('CommentView', () => {
  it('shows the time to the second, in the message timestamp look, after the author', () => {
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
    expect(time).toHaveClass('ml-auto');
    const line = time!.parentElement!;
    expect(line.firstElementChild).toHaveTextContent('Agent');
    expect(line.lastElementChild).toBe(time);
    expect(screen.getByText('Done.')).toBeInTheDocument();
  });

  it('shows no time when written_at cannot be parsed', () => {
    render(
      <ol>
        <CommentView comment={{ author: 'person', written_at: 'not a time', body: 'Why?' }} />
      </ol>,
    );
    expect(screen.getByTestId('board-comment').querySelector('time')).toBeNull();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Why?')).toBeInTheDocument();
  });
});
