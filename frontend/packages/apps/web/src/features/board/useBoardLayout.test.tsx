import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { SESSION_ID } from '@delta/api-mocks';
import type { ApiClient } from '@delta/api-client';
import type { Board } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { board, stubBoardBrowser, warmUpLayout } from './BoardPane.testkit';
import { LAYOUT_TIMEOUT_MS, LayoutTimeoutError, setLayoutEngineFactory } from './layout';
import { stalledEngines } from './layout.testkit';
import { forgetBoardLayouts, useBoardLayout } from './useBoardLayout';

/** A client that keeps no layout and drops every save. */
const client = {
  getBoardLayout: () => Promise.resolve(null),
  saveBoardLayout: () => Promise.resolve(),
} as unknown as ApiClient;

function wrapper({ children }: { children: ReactNode }) {
  return <ApiProvider client={client}>{children}</ApiProvider>;
}

/** Lay `first` out at `path`, as the pane would; rerender with another board. */
function renderLayout(path: string, first: Board) {
  return renderHook(
    ({ subject }: { subject: Board }) =>
      useBoardLayout(SESSION_ID, path, subject, subject.title, null, 'sans-serif'),
    { wrapper, initialProps: { subject: first } },
  );
}

beforeAll(async () => {
  stubBoardBrowser();
  await warmUpLayout();
});

afterEach(() => {
  vi.useRealTimers();
  setLayoutEngineFactory(null);
  forgetBoardLayouts();
});

describe('useBoardLayout’s time limit', () => {
  it('keeps the picture on screen when a layout takes too long, and starts a new engine', async () => {
    const first = board('b-slow', 'one', ['Start', 'End']);
    const { result, rerender } = renderLayout('slow.board.json', first);
    await waitFor(() => expect(result.current.status).toBe('placed'));
    const shown = result.current;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    vi.useFakeTimers();
    const engines = stalledEngines();
    rerender({ subject: board('b-slow', 'two', ['Start', 'Middle', 'End']) });
    await act(() => vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS));

    expect(result.current).toBe(shown);
    expect(engines.map((engine) => engine.terminated)).toEqual([true]);
    expect(warn).toHaveBeenCalledWith(
      '[board.layout-timeout]',
      expect.any(LayoutTimeoutError),
      { path: 'slow.board.json', nodes: 3, edges: 2 },
    );

    rerender({ subject: board('b-slow', 'three', ['Start', 'Middle', 'End', 'After']) });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(engines.map((engine) => engine.terminated)).toEqual([true, false]);
    warn.mockRestore();
  });

  it('waits for the first layout of a board however long it takes', async () => {
    vi.useFakeTimers();
    const engines = stalledEngines();

    const { result } = renderLayout('first.board.json', board('b-first', 'one', ['Start', 'End']));
    await act(() => vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS * 10));

    expect(result.current.status).toBe('pending');
    expect(engines.map((engine) => engine.terminated)).toEqual([false]);
  });
});
