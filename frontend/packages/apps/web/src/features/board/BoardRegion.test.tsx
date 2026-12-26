import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { consoleSink } from '../../reporting/consoleSink';
import { BoardRegion } from './BoardRegion';

vi.mock('../../reporting/consoleSink', () => ({ consoleSink: vi.fn() }));

/** How often the board's code was asked for, and whether it is there. */
const code = vi.hoisted(() => ({ loads: 0, available: false }));
vi.mock('../../reporting/reloadableLazy', async (original) => {
  const { reloadableLazy } =
    await original<typeof import('../../reporting/reloadableLazy')>();
  return {
    // The real thing around a load the test decides on: a module mock that
    // failed once is not evaluated again.
    reloadableLazy: () =>
      reloadableLazy<{ sessionId: string }>(async () => {
        code.loads += 1;
        if (!code.available) {
          throw new Error('failed to fetch the module');
        }
        return ({ sessionId }) => {
          if (sessionId === 'crash') {
            throw new Error('the board crashed');
          }
          return <p>the board of {sessionId}</p>;
        };
      }),
  };
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it('loads the board’s code again when tried again after a failed load', async () => {
  const { rerender } = render(<BoardRegion sessionId="a" />);

  expect(await screen.findByText('The board could not be displayed.')).toBeInTheDocument();
  expect(code.loads).toBe(1);
  // Nothing but trying again loads it.
  rerender(<BoardRegion sessionId="a" />);
  expect(code.loads).toBe(1);
  expect(vi.mocked(consoleSink)).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ operation: 'region.board' }),
  );

  // Loading again is not enough in every engine.
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();

  code.available = true;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  expect(await screen.findByText('the board of a')).toBeInTheDocument();
  expect(code.loads).toBe(2);

  // Loaded, it is not asked for again.
  rerender(<BoardRegion sessionId="b" />);
  expect(await screen.findByText('the board of b')).toBeInTheDocument();
  expect(code.loads).toBe(2);

  // A crash of the loaded board has no use for a reload.
  rerender(<BoardRegion sessionId="crash" />);
  expect(await screen.findByText('The board could not be displayed.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument();
});
