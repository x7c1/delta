import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createServerSink,
  MAX_HELD,
  MAX_PER_WINDOW,
  WINDOW_MS,
  type SendReport,
} from './createServerSink';

describe('the server sink', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setUp({ connected = true } = {}) {
    const send = vi.fn<SendReport>(() => Promise.resolve());
    const state = { connected };
    const sink = createServerSink({
      connection: () => (state.connected ? send : null),
      pageBuild: 'v1.0.0',
    });
    /** One place that fails, so that its reports have one stack. */
    const fail = (message: string) =>
      sink.report({ level: 'error', operation: 'board.edit', error: new Error(message) });
    const sent = () =>
      send.mock.calls.map(([{ operation, message, count }]) => [operation, message, count]);
    return { send, sink, state, fail, sent };
  }

  it('sends a failure at once, and its repeats as one count when the minute is over', () => {
    const { fail, sent } = setUp();
    for (let i = 0; i < 5; i += 1) {
      fail('refused');
    }
    expect(sent()).toEqual([['board.edit', 'Error: refused', 1]]);

    vi.advanceTimersByTime(WINDOW_MS);
    expect(sent().slice(1)).toEqual([['board.edit', 'Error: refused', 4]]);

    vi.advanceTimersByTime(WINDOW_MS * 3);
    expect(sent()).toHaveLength(2);
  });

  it('sends so many in a minute, and says how many it dropped', () => {
    const { fail, sent, send } = setUp();
    for (let i = 0; i < MAX_PER_WINDOW + 7; i += 1) {
      fail(`failure ${i}`);
    }
    expect(sent()).toHaveLength(MAX_PER_WINDOW);

    vi.advanceTimersByTime(WINDOW_MS);
    expect(sent()).toHaveLength(MAX_PER_WINDOW + 1);
    expect(send.mock.lastCall?.[0]).toMatchObject({
      level: 'warning',
      operation: 'reporting.dropped',
      details: { dropped: 7 },
    });

    fail('in the next minute');
    expect(sent()).toHaveLength(MAX_PER_WINDOW + 2);
  });

  it('holds reports, up to a limit, until the page has a token', () => {
    const { fail, sent, sink, state } = setUp({ connected: false });
    // The first one twice, and three more than can be held.
    for (let i = -1; i < MAX_HELD + 3; i += 1) {
      fail(`failure ${Math.max(i, 0)}`);
    }
    sink.sendHeld();
    expect(sent()).toEqual([]);

    state.connected = true;
    sink.sendHeld();
    expect(sent()).toHaveLength(MAX_HELD + 1);
    expect(sent()[0]).toEqual(['board.edit', 'Error: failure 0', 2]);
    expect(sent().at(-1)?.[0]).toBe('reporting.dropped');

    sink.sendHeld();
    expect(sent()).toHaveLength(MAX_HELD + 1);
  });

  // A rejection nobody handled would fail the test run.
  it('drops a failed send without retrying or rejecting', async () => {
    const { fail, sent, send } = setUp();
    send.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    fail('refused');
    await vi.advanceTimersByTimeAsync(WINDOW_MS * 2);

    expect(sent()).toHaveLength(1);
  });
});
