import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consoleSink } from './consoleSink';
import type { FailureReport } from './failureReport';
import { reportError, reportWarning } from './report';

vi.mock('./consoleSink', () => ({ consoleSink: vi.fn() }));

function onlyReport(): FailureReport {
  expect(consoleSink).toHaveBeenCalledOnce();
  return vi.mocked(consoleSink).mock.calls[0][0];
}

/** The first frame of `error`’s stack. */
function firstFrame(error: Error): string | undefined {
  return error.stack?.split('\n').find((line) => /^\s+at /.test(line));
}

describe('the reporter', () => {
  beforeEach(() => vi.mocked(consoleSink).mockClear());

  it('hands the sink the caught Error itself, with the operation and details', () => {
    const caught = new Error('refused', { cause: 'offline' });
    reportError('board.layout', { caught, details: { path: 'a.board.json' } });

    const report = onlyReport();
    expect(report).toEqual({
      level: 'error',
      operation: 'board.layout',
      error: caught,
      details: { path: 'a.board.json' },
    });
    expect(report.error).toBe(caught);
  });

  it.each([['a string'], [{ code: 7 }], [undefined]])(
    'wraps a caught value that is not an Error: %j',
    (caught) => {
      reportWarning('board.edit', { caught });

      const { level, error } = onlyReport();
      expect(level).toBe('warning');
      expect(error).toBeInstanceOf(Error);
      expect('cause' in error).toBe(true);
      expect(error.cause).toBe(caught);
    },
  );

  it('gives a report with nothing caught a stack that starts at its caller', () => {
    function describesAState() {
      reportWarning('board.history-base');
    }
    describesAState();

    const { error } = onlyReport();
    expect('cause' in error).toBe(false);
    expect(firstFrame(error)).toContain('describesAState');
  });
});
