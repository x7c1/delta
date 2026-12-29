/**
 * `preparation_progress` frames: the latest clone progress of a session that
 * waits for Delta to clone its repository, and its end with the start.
 *
 * Shared helpers live in liveStore.testkit.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@delta/wire-gen';
import { useLiveStore } from './liveStore';
import { reset } from './liveStore.testkit';

function progress(
  sessionId: string,
  phase: string,
  percent?: number,
): SessionEvent {
  return {
    kind: 'preparation_progress',
    session_id: sessionId,
    repo_owner: 'x7c1',
    repo_name: 'delta',
    phase,
    ...(percent !== undefined ? { percent } : {}),
  };
}

describe('liveStore preparation_progress', () => {
  beforeEach(() => {
    reset();
    useLiveStore.setState({ preparation: {} });
  });

  it('keeps only the latest frame of each session', () => {
    const store = useLiveStore.getState();
    store.applyEvent(progress('sess-1', 'Receiving objects', 10));
    store.applyEvent(progress('sess-2', 'Enumerating objects'));
    store.applyEvent(progress('sess-1', 'Resolving deltas', 80));

    expect(useLiveStore.getState().preparation).toEqual({
      'sess-1': {
        repository: 'x7c1/delta',
        phase: 'Resolving deltas',
        percent: 80,
      },
      'sess-2': {
        repository: 'x7c1/delta',
        phase: 'Enumerating objects',
        percent: undefined,
      },
    });
  });

  it.each<[string, SessionEvent]>([
    ['registers', { kind: 'session_registered', session_id: 'sess-1' }],
    [
      'fails',
      {
        kind: 'spawn_failed',
        session_id: 'sess-1',
        reason: 'could not clone x7c1/delta: no network',
        cancelled: false,
      },
    ],
    ['is removed', { kind: 'session_removed', session_id: 'sess-1' }],
    [
      'leaves preparing',
      { kind: 'preparation_finished', session_id: 'sess-1' },
    ],
  ])('forgets a session’s progress once it %s', (_name, ending) => {
    const store = useLiveStore.getState();
    store.applyEvent(progress('sess-1', 'Receiving objects', 45));
    store.applyEvent(progress('sess-2', 'Receiving objects', 5));

    store.applyEvent(ending);

    expect(Object.keys(useLiveStore.getState().preparation)).toEqual([
      'sess-2',
    ]);
  });
});
