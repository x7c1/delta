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
   * Read only while the session's row says `preparing`. The entry is dropped
   * as soon as the session leaves `preparing` (`preparation_finished`, which
   * the server sends as the session's launch starts, before the row is
   * refetched), and when the session's start ends any other way — it
   * registers, fails or is removed — so the map holds only sessions still
   * waiting for their clone.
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
 * The session's clone has nothing left to describe: the session left
 * `preparing` (the clone landed and its launch started), or its start ended
 * otherwise — it bound, it failed (the clone included), or it was removed.
 */
export function reducePreparationEnded(
  state: PreparationState,
  event: Extract<
    SessionEvent,
    {
      kind:
        | 'preparation_finished'
        | 'session_registered'
        | 'spawn_failed'
        | 'session_removed';
    }
  >,
): PreparationState | Partial<PreparationState> {
  if (!(event.session_id in state.preparation)) {
    return state;
  }
  const preparation = { ...state.preparation };
  delete preparation[event.session_id];
  return { preparation };
}
