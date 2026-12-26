import { afterEach, describe, expect, it, vi } from 'vitest';
import { consoleSink } from './consoleSink';

describe('consoleSink', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes an error and a warning at their own levels', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = new Error('refused');

    consoleSink({ level: 'error', operation: 'auth.exchange', error });
    consoleSink({
      level: 'warning',
      operation: 'board.edit',
      error,
      details: { path: 'a.board.json' },
    });

    expect(errors).toHaveBeenCalledExactlyOnceWith('[auth.exchange]', error);
    expect(warnings).toHaveBeenCalledExactlyOnceWith('[board.edit]', error, {
      path: 'a.board.json',
    });
  });
});
