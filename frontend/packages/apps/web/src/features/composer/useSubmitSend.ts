import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Send, SendRequest } from '@delta/wire-gen';
import {
  ApiError,
  invalidateSessions,
  useCreateSendMutation,
} from '@delta/api-client';
import { useApiClient } from '../../data/apiContext';
import { useLiveStore, type SendingItem } from '../../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';

/**
 * The one path every composer submit takes, shared by the composer's Send and
 * the failed-spawn Retry. It owns the client-side bookkeeping around
 * `POST /api/sends`:
 *
 * 1. record a `sending` chip for the surface the user submitted on, so the
 *    send-activity strip reacts instantly (the server knows nothing yet);
 * 2. fire the POST (the mutation's onSuccess patches the accepted send into
 *    the session's open-send cache, so the chip is server-backed without a
 *    fetch gap);
 * 3. on success, swap the `sending` chip for a tracked local send keyed by the
 *    REAL ids the server returned — it keeps the chip alive after the send
 *    matches its transcript line, until the turn-end event lands — and, for a
 *    new-session target, track the spawn (the workspace focuses the new session
 *    by that id at once if the user is still waiting on the new-session screen,
 *    and a failed launch marks the tracked entry so its session's Retry finds
 *    the launch configuration) and refetch the session list
 *    the accepted send just added a row to;
 * 4. on failure, keep the chip as a recoverable `failed` row — except a
 *    `resume_unavailable` rejection, where the turn can never start (the
 *    transcript is gone): the chip is dropped outright and the session is
 *    flagged so the inline notice shows instead. A `session_hooks_unreachable`
 *    rejection keeps its failed chip (the text is not lost) and refetches the
 *    session list: the composer only sends there from a stale view, and the
 *    fresh row carries the flag that shows the lost-contact notice.
 *
 * Resolves with the accepted send; rejects with the original error after the
 * bookkeeping above, so callers only add their own post-success steps.
 */
export function useSubmitSend(): (args: {
  target: SendingItem['target'];
  text: string;
  body: SendRequest;
}) => Promise<Send> {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const mutation = useCreateSendMutation(client);
  const beginSending = useLiveStore((state) => state.beginSending);
  const failSending = useLiveStore((state) => state.failSending);
  const removeSending = useLiveStore((state) => state.removeSending);
  const recordLocalSend = useLiveStore((state) => state.recordLocalSend);
  const trackSpawn = useLiveStore((state) => state.trackSpawn);
  const markResumeUnavailable = useLiveStore(
    (state) => state.markResumeUnavailable,
  );

  return useCallback(
    async ({ target, text, body }) => {
      const id = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      beginSending({
        id,
        target,
        text,
        status: 'sending',
        createdAt: Date.now(),
      });
      try {
        const { send } = await mutation.mutateAsync(body);
        // The send's turn already ended before this `onSuccess` ran when its
        // submit was flagged `dropOnResolve` by `endTurnForSession`: the
        // turn-end raced ahead of the POST under load, and the racing submit
        // is exactly the one with this id. Staging the send now would leave a
        // chip with no future drain trigger (the turn-end already drained an
        // empty set, and the same send is absent from the server's open list
        // once it matches), so the submit is removed without `recordLocalSend`.
        const raced =
          useLiveStore.getState().sending.find((item) => item.id === id)
            ?.dropOnResolve === true;
        removeSending(id);
        if (!raced) {
          recordLocalSend({
            sendId: send.id,
            sessionId: send.session_id,
            threadId: send.thread_id,
            text: send.text,
            createdAt: Date.now(),
          });
        }
        if (target.kind === 'new-session') {
          // The spawn registration is independent of the per-send chip: it
          // tracks the session itself (focus handoff, failure retry payload),
          // so it always runs on a successful POST whether or not the first
          // send raced its turn-end.
          //
          // Where the user is AT THIS MOMENT decides the spawn's focus
          // hand-over, and the decision is taken here rather than in the
          // workspace's hand-over effect. The question the policy asks — "was
          // the user waiting on the new-session screen when the server
          // answered?" — is asked exactly once, of the focus as it stands when
          // the POST resolves; the effect instead sees `spawns` and focus as
          // two independent stores converging over some number of renders, so
          // anything that moved focus in between would read as "the user left"
          // and spend a hand-over that was merely late.
          //
          // If they are elsewhere, they went and did something else — resumed
          // another conversation, say — so the hand-over is recorded already
          // spent: focus stays where they put it now, AND opening the
          // new-session screen later leaves them there, instead of dropping
          // them into a session they had already moved on from.
          const userAwaitingSpawn =
            useNavStore.getState().focusedSessionId === NEW_SESSION_FOCUS;
          trackSpawn({
            focusHandedOver: !userAwaitingSpawn,
            sessionId: send.session_id,
            threadId: send.thread_id,
            text: send.text,
            firstSendId: send.id,
            workdir: target.workdir,
            launchOptionIds: target.launchOptionIds,
            provider: target.provider,
            worktree: target.worktree,
            pullRequestNumber: target.pullRequestNumber,
          });
          // A user still on the new-session screen is about to be taken to
          // this session, so the terminal they had open there comes with them
          // (on the small layout a session with no entry would otherwise start
          // with its overlay closed). Gated like the hand-over: a send that
          // lands with the user elsewhere — or a failed spawn's Retry, sent
          // from that session's own row — was not composed beside the
          // new-session screen's terminal, so its flag says nothing about it.
          if (userAwaitingSpawn) {
            useNavStore
              .getState()
              .carryNewSessionTerminalOver(send.session_id);
          }
          // The server wrote the session row before it launched anything, so
          // the list is already stale: refetch it now rather than waiting for
          // the `session_registered` broadcast a second or more later. The
          // workspace focuses the spawn off the tracked entry above — this is
          // what lets the focused session's own card, threads and transcript
          // arrive right behind it.
          invalidateSessions(queryClient);
        }
        return send;
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.code === 'resume_unavailable' &&
          target.kind === 'thread'
        ) {
          removeSending(id);
          markResumeUnavailable(target.sessionId);
        } else {
          if (
            error instanceof ApiError &&
            error.code === 'session_hooks_unreachable'
          ) {
            // The list this composer rendered from did not know yet — the
            // send itself may have been what adopted the pane. The refetch
            // brings the flag, which disables Send and shows the notice
            // saying what to do instead.
            invalidateSessions(queryClient);
          }
          // Two send failures carry a message that says something the chip's
          // own copy cannot, so it goes onto the chip. A refused launch option
          // names the field, or the config key path, the selection got wrong,
          // so the user can fix the registry row instead of guessing which of
          // their ticked options the server disliked. A closed session whose
          // worktree cannot be rebuilt names why it cannot be resumed.
          failSending(
            id,
            error instanceof ApiError &&
              (error.code === 'launch_option_rejected' ||
                error.code === 'worktree_unrecoverable')
              ? error.message
              : undefined,
          );
        }
        throw error;
      }
    },
    [
      beginSending,
      mutation,
      removeSending,
      recordLocalSend,
      trackSpawn,
      queryClient,
      markResumeUnavailable,
      failSending,
    ],
  );
}
