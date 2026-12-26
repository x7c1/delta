import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@delta/api-client';
import { MutationObserver } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createQueryClient } from '../App';
import { consoleSink } from './consoleSink';
import { reactRootOptions, reportWindowFailures } from './entryPoints';
import { RegionFrame } from './RegionFrame';
import { reportWarning } from './report';

vi.mock('./consoleSink', () => ({ consoleSink: vi.fn() }));

const reports = () => vi.mocked(consoleSink).mock.calls.map(([report]) => report);

beforeEach(() => vi.mocked(consoleSink).mockClear());

describe('React’s root', () => {
  let root: Root;
  beforeEach(() => {
    root = createRoot(document.createElement('div'), reactRootOptions);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
  });

  const error = () => new Error('kaboom');
  function Boom({ thrown }: { thrown: Error }): ReactNode {
    throw thrown;
  }

  it('reports a crash no boundary caught, with its component stack', async () => {
    const thrown = error();
    // Outside `act`, which would take the error instead of the root's handler.
    root.render(<Boom thrown={thrown} />);

    await waitFor(() => expect(reports()).toHaveLength(1));
    expect(reports()).toEqual([
      {
        level: 'error',
        operation: 'react.uncaught',
        error: thrown,
        details: { componentStack: expect.stringContaining('Boom') },
      },
    ]);
  });

  it('writes nothing of a crash its region reported', () => {
    act(() =>
      root.render(
        <RegionFrame name="region.board" loading={null} crashed={() => null}>
          <Boom thrown={error()} />
        </RegionFrame>,
      ),
    );

    expect(reports().map(({ operation }) => operation)).toEqual(['region.board']);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe('the window', () => {
  // A target of its own, so that no handler outlives its test.
  let target: EventTarget;
  beforeEach(() => {
    target = new EventTarget();
    reportWindowFailures(target as Window);
  });

  const rejection = (reason: unknown) =>
    Object.assign(new Event('unhandledrejection'), { reason });

  it('reports an error thrown outside React once', () => {
    const error = new Error('in a timer');
    target.dispatchEvent(new ErrorEvent('error', { error, message: 'in a timer' }));

    expect(reports()).toEqual([{ level: 'error', operation: 'window.error', error }]);
  });

  it('reports where an error without an Error happened', () => {
    target.dispatchEvent(
      new ErrorEvent('error', { message: 'Script error.', filename: 'a.js', lineno: 3 }),
    );

    expect(reports()).toEqual([
      expect.objectContaining({ details: { source: 'a.js', line: 3, column: 0 } }),
    ]);
  });

  it('ignores the ResizeObserver notices', () => {
    for (const message of [
      'ResizeObserver loop completed with undelivered notifications.',
      'ResizeObserver loop limit exceeded',
    ]) {
      target.dispatchEvent(new ErrorEvent('error', { message }));
    }

    expect(reports()).toEqual([]);
  });

  it('reports an unhandled rejection once', () => {
    const error = new Error('nobody waited');
    target.dispatchEvent(rejection(error));

    expect(reports()).toEqual([
      { level: 'error', operation: 'window.unhandled-rejection', error },
    ]);
  });

  it('leaves out an error that was reported already', () => {
    const error = new Error('seen');
    reportWarning('board.edit', { caught: error });
    target.dispatchEvent(rejection(error));
    target.dispatchEvent(new ErrorEvent('error', { error, message: 'seen' }));

    expect(reports()).toHaveLength(1);
  });
});

describe('the query client', () => {
  /** Let the caches report what they were told. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const failingWith = (error: Error) => () => Promise.reject(error);

  it('reports a query that failed with anything but the server’s answer', async () => {
    const error = new TypeError('Failed to fetch');
    const client = createQueryClient();
    await expect(
      client.fetchQuery({ queryKey: ['session-board', 's', 'p'], queryFn: failingWith(error) }),
    ).rejects.toBe(error);

    await waitFor(() =>
      expect(reports()).toEqual([
        {
          level: 'error',
          operation: 'query.fetch',
          error,
          details: { query: 'session-board' },
        },
      ]),
    );
  });

  it('does not report an ApiError of a query or a mutation', async () => {
    const error = new ApiError(500, 'the server failed');
    const client = createQueryClient();
    await expect(
      client.fetchQuery({ queryKey: ['a'], queryFn: failingWith(error) }),
    ).rejects.toBe(error);
    await expect(
      new MutationObserver(client, { mutationFn: failingWith(error) }).mutate(),
    ).rejects.toBe(error);
    await settle();

    expect(reports()).toEqual([]);
  });

  it('reports a failed mutation, under the name of the feature that reports it', async () => {
    const client = createQueryClient();
    const mutate = (error: Error) =>
      new MutationObserver(client, { mutationFn: failingWith(error) }).mutate();

    await mutate(new TypeError('Load failed')).catch(() => {});
    await settle();
    expect(reports().map(({ operation }) => operation)).toEqual(['mutation.run']);

    await mutate(new TypeError('Load failed')).catch((caught: unknown) =>
      reportWarning('board.edit', { caught }),
    );
    await settle();
    expect(reports().map(({ operation }) => operation)).toEqual([
      'mutation.run',
      'board.edit',
    ]);
  });
});
