import type { StateCreator } from 'zustand';
import type { SessionId } from '@delta/model';
import type { SessionEvent } from '@delta/wire-gen';
import type { EventReducer } from './eventReducer';

/**
 * How far the clone a `preparing` session waits for has got: the latest
 * `preparation_progress` frame for that session, as it came.
 */
export interface PreparationProgress {
  /** The repository being cloned, `owner/repo`. */
  repository: string;
  /** The phase git reports, in git's own words (`Receiving objects`, …). */
  phase: string;
  /**
   * How far through `phase`, in percent; `undefined` for a phase git gives a
   * count rather than a percentage for.
   */
  percent: number | undefined;
}

export interface PreparationSlice {
  /**
   * The latest clone progress per preparing session. Replace-latest: only the
   * newest frame of each session matters. A session with no entry has heard no
   * frame yet — a clone that has just started, or a page loaded mid-clone,
   * since the frames are never replayed.
   *
   * Read only while the session's row says `preparing`: the server announces
   * no event when the clone is done and the launch starts, so an entry can
   * outlive that moment, and it is the row's status (refetched on the next
   * lifecycle event) that decides whether it is shown. The entry is dropped
   * when the session's start ends — it registers, fails or is removed — so the
   * map holds only sessions still on their way up.
   */
  preparation: Record<SessionId, PreparationProgress>;
}

type PreparationState = Pick<PreparationSlice, 'preparation'>;

export const createPreparationSlice: StateCreator<
  PreparationSlice,
  [],
  [],
  PreparationSlice
> = () => ({
  preparation: {},
});

/** A clone a preparing session waits for reported how far it has got. */
export const reducePreparationProgress: EventReducer<
  PreparationState,
  'preparation_progress'
> = (state, event) => ({
  preparation: {
    ...state.preparation,
    [event.session_id]: {
      repository: `${event.repo_owner}/${event.repo_name}`,
      phase: event.phase,
      percent: event.percent,
    },
  },
});

/**
 * The session's start ended — it bound, it failed (the clone included), or it
 * was removed — so its clone progress has nothing left to describe.
 */
export function reducePreparationEnded(
  state: PreparationState,
  event: Extract<
    SessionEvent,
    { kind: 'session_registered' | 'spawn_failed' | 'session_removed' }
  >,
): PreparationState | Partial<PreparationState> {
  if (!(event.session_id in state.preparation)) {
    return state;
  }
  const preparation = { ...state.preparation };
  delete preparation[event.session_id];
  return { preparation };
}
