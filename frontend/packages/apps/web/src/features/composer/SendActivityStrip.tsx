import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SessionId } from '@delta/model';
import { Badge, Button, Spinner } from '@delta/ui-kit';
import {
  ApiError,
  invalidateSessions,
  useCancelSendMutation,
  useReleaseSendMutation,
  useStopTurnMutation,
} from '@delta/api-client';
import { useApiClient } from '../../data/apiContext';
import { useLiveStore } from '../../store/liveStore';
import { useNotificationStore } from '../../store/notificationStore';
import { boardNotice } from '../transcript/boardNotice';
import { useNewSessionSend } from './useNewSessionSend';
import type { SendActivityEntry } from './useSendActivity';

export interface SendActivityStripProps {
  /** The send-activity rows for the active surface (see `useSendActivity`). */
  entries: SendActivityEntry[];
  /**
   * True while the surface's session is still starting (`status: 'spawning'`),
   * relayed by the transcript pane which already resolves it. It only changes
   * what a `queued` row says: every send accepted during the launch window sits
   * `queued` until the launch binds, whichever provider it starts. Defaults to
   * `false` — a surface that never starts a session.
   */
  sessionSpawning?: boolean;
  /**
   * The session the surface shows, or `null` (the default) on the new-session
   * screen. Needed for the "Stop" control, which acts on the session's turn
   * rather than on a row.
   */
  sessionId?: SessionId | null;
  /**
   * Whether the session's provider runs in an attachable terminal
   * (`ProviderCapabilities.has_terminal` — Claude). Only such a session gets
   * "Stop", which presses Escape in that terminal; a terminal-less provider is
   * interrupted through its own wire. `undefined` (not known yet) hides the
   * control.
   */
  providerHasTerminal?: boolean;
}

/** The "Stop" control's tooltip. */
const STOP_TOOLTIP =
  'Interrupt Claude, like pressing Escape in the terminal. ' +
  'Queued messages then go out.';

/**
 * How a pending send's text renders in the rows where the strip holds the only
 * copy of it on screen: `queued`, `dispatched`, held, an in-flight submit and
 * the failed outcome rows.
 *
 * The text is shown in full rather than clipped to one line: the strip is the
 * only place a queued send appears until it dispatches, and a queued send has
 * no edit control — the user reads it, copies it, cancels the row and composes
 * again. A clipped row makes all of that impossible, so `whitespace-pre-wrap`
 * keeps the line breaks the user typed and `wrap-break-word` wraps a long unbroken
 * token instead of letting it overflow the row.
 *
 * `max-h-40 overflow-y-auto` caps the height so a very long prompt scrolls
 * inside its row. 10rem is the composer's own growth cap
 * (`COMPOSER_MAX_HEIGHT` in `autoGrow.ts`), so the copy of a prompt that
 * appears after Send never stands taller than the box it was typed in. The
 * strip rides the bottom overlay, which is anchored to the pane's bottom edge
 * and grows upward, so an uncapped row would not move the input — it would
 * bury the transcript behind the strip and run off the top of the pane, where
 * nothing scrolls it back into view.
 */
const pendingTextClass =
  'max-h-40 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap wrap-break-word text-fg';

/**
 * The one exception: a `local` row stands for a send already echoed into the
 * transcript directly above the strip, so its full text is on screen a few
 * pixels away. Repeating it here buys nothing and costs the area the reply
 * arrives in, so that row clamps to a single line.
 *
 * `line-clamp-1` rather than `truncate`: this directory is checked for the
 * `truncate` class the strip's spans used to carry, and the clamp box does the
 * same job — the typed line breaks collapse into one ellipsised line.
 */
const clampedTextClass = 'min-w-0 flex-1 line-clamp-1 wrap-break-word text-fg';

/**
 * The send-activity strip above the composer: the sends the user is still
 * waiting on. The server's open-send list feeds only some of the rows; the
 * rest are thin client-side complements (see `useSendActivity`):
 *
 * - a `queued` send is parked server-side and dispatches when the session goes
 *   idle — labelled so it reads as deliberate waiting, not a failure (queued
 *   sends used to look stuck and provoked duplicate resubmits). While the
 *   session is still starting the label says so instead: nothing is busy, the
 *   session is simply not up yet (see `sessionSpawning`);
 * - a `dispatched` send has reached the agent and is waiting on the reply (an
 *   "awaiting reply" spinner); an in-flight submit (the POST itself) shows a
 *   "sending" spinner;
 * - a send whose turn is running keeps an in-progress spinner until the
 *   turn-end event lands;
 * - a submit the server rejected renders a distinct row with Dismiss (and, for
 *   a new-session submit, Retry) so it is recoverable (see `outcomeRow`). A
 *   launch that was ACCEPTED and then never bound is not shown here at all:
 *   its session row is kept and marked `failed`, so its prompt, its reason and
 *   its Retry / Remove actions are on that session's own screen
 *   (`FailedSessionPane`).
 *
 * Both `queued` and `dispatched` rows carry a Cancel control: a queued send
 * is dropped before it ever touches the pane, and a dispatched send whose
 * echo has not arrived (the user pressed Escape in the TUI to discard the
 * composer buffer, leaving the row stuck `dispatched` indefinitely) is
 * cancelled by the server injecting `Escape` into the pane on the user's
 * behalf. On a `409` (the dispatched send already echoed, or the queued one
 * already dispatched into an in-flight turn) the same refetch reconciles
 * the strip.
 *
 * A queued row with a non-null `held_at` is a *held* send: the server
 * will not dispatch it on its own, so the user decides. Two paths produce
 * one, and the row looks the same either way — it was composed before a
 * server restart (possibly long ago) and recovered at boot, or its
 * keystrokes vanished twice running and the echo deadline parked it (the
 * `send_parked` notice explains that case). Silently re-sending either was
 * rejected in review: stale text can land in a conversation that has moved
 * on, and a swallowed message keeps being swallowed until the user clears
 * whatever is eating it. Such a row renders with a neutral "Held — send or
 * cancel" label and an explicit Send action (the release endpoint) alongside
 * the usual Cancel.
 *
 * The header carries a "Stop" control for a running Claude turn: the server
 * presses Escape in the session's pane (then empties its composer) and
 * ends the turn without waiting for Claude Code to confirm it. That also recovers a turn Delta still shows
 * running after Claude ended it without a signal (Escape pressed in the pane
 * before any reply streamed fires no `Stop` hook and writes no interrupt
 * marker), which would otherwise hold every queued send back forever. It is
 * shown only while the session's turn is running, which a dispatched send
 * still awaiting its echo has not started — that row keeps its own Cancel. The
 * server's `turn_interrupted` then clears the spinner and the next queued send
 * dispatches.
 */
export function SendActivityStrip({
  entries,
  sessionSpawning = false,
  sessionId = null,
  providerHasTerminal,
}: SendActivityStripProps) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const removeSending = useLiveStore((state) => state.removeSending);
  const forgetLocalSend = useLiveStore((state) => state.forgetLocalSend);
  const forgetParkedSend = useLiveStore((state) => state.forgetParkedSend);
  const showError = useNotificationStore((state) => state.showError);
  const retrySpawn = useNewSessionSend();
  const cancelSend = useCancelSendMutation(client);
  const releaseSend = useReleaseSendMutation(client);
  const stopTurn = useStopTurnMutation(client);
  // Whether the session has a turn in flight: the per-thread running flag
  // `turn_started` sets and `turn_completed` / `turn_interrupted` clear (and
  // the sends envelope re-seeds after a reconnect).
  const turnRunning = useLiveStore((state) =>
    sessionId === null ? false : state.runningThreads[sessionId] !== undefined,
  );

  if (entries.length === 0) {
    return null;
  }

  // Sends parked server-side (queued) until the session is idle.
  const queuedCount = entries.filter(
    (entry) => entry.kind === 'server' && entry.send.status === 'queued',
  ).length;

  // Whether any entry is actively in progress (i.e. not a failure row). Drives
  // the single header spinner: keeping the running indicator in the stable
  // header avoids shifting each row's text when an icon appears mid-flight.
  const hasActiveWork = entries.some(
    (entry) =>
      entry.kind === 'server' ||
      entry.kind === 'local' ||
      (entry.kind === 'sending' && entry.item.status !== 'failed'),
  );

  // The session whose turn "Stop" would stop, or `null` when the control is
  // hidden: a Claude session whose turn is running (the strip's spinner is
  // up). A dispatched send still awaiting its echo has no running turn yet —
  // the flag is set by `turn_started`, i.e. the echo — so that row is left to
  // its own Cancel. The `dispatched` status alone does not say the echo is
  // still awaited: a send stays `dispatched` after its echo until its
  // transcript line is ingested, and in that state its Cancel is refused
  // (`send_not_cancellable`), so Stop must stay available.
  const stopSession =
    providerHasTerminal === true && hasActiveWork && turnRunning
      ? sessionId
      : null;

  /**
   * A row the user has to answer: a submit the server rejected, with the
   * actions that clear it.
   */
  const outcomeRow = ({
    key,
    text,
    message,
    actions,
    reason,
  }: {
    key: string;
    /** The message the row stands for. */
    text: string;
    /** The line saying what the user can do about it. */
    message: string;
    actions: ReactNode;
    /**
     * What the server said happened, when it could name it (the
     * `SendingItem.reason` of a refused launch option, or of a closed session
     * whose worktree cannot be rebuilt).
     * Shown verbatim *under* the generic line rather than replacing it: that
     * line says what to do, this says what happened.
     */
    reason?: string;
  }) => (
    // The card sits in a plain `<li>` rather than being the `<li>`: the list's
    // `divide-y` draws its line as a top border on the row element, which on a
    // bordered card would repaint that card's own top edge in the neutral
    // token and leave it mismatched with its other three sides.
    <li key={key} className="py-1" data-testid="pending-item">
      <div className="space-y-1 rounded-sm border border-danger/30 bg-danger/10 px-2 py-1.5">
        <div className="flex items-start gap-2">
          <Badge className="shrink-0" tone="warning">
            failed
          </Badge>
          <span className={pendingTextClass} data-testid="pending-text">
            {text}
          </span>
        </div>
        <p className="text-danger">{message}</p>
        {reason && (
          <p
            className="wrap-break-word text-muted"
            data-testid="pending-fail-reason"
          >
            {reason}
          </p>
        )}
        <div className="flex justify-end gap-2">{actions}</div>
      </div>
    </li>
  );

  const sendRow = (
    key: string,
    text: string,
    status: ReactNode,
    /** How the row's text renders; only the `local` row overrides it. */
    textClass: string = pendingTextClass,
  ) => (
    <li
      key={key}
      // `items-start`, not `items-center`: the text now wraps over as many
      // lines as the user typed, and a status label vertically centred
      // against a 20-line prompt floats in the middle of nowhere. Pinned to
      // the top it stays next to the row's first line. On a one-line row the
      // text sits a few pixels higher than before — the status controls are
      // the taller side of the row, so centring used to nudge the text down.
      className="flex items-start justify-between gap-2 py-1"
      data-testid="pending-item"
    >
      <span className={textClass} data-testid="pending-text">
        {/* Delta's own notice about a board reads as in the conversation. */}
        {boardNotice(text)?.summary ?? text}
      </span>
      {status}
    </li>
  );

  return (
    <div className="space-y-1 rounded-sm border border-warning/30 bg-warning/10 px-2 py-1.5 text-caption">
      <div className="flex items-center gap-2 font-medium text-warning">
        <span>In progress</span>
        {hasActiveWork && (
          <Spinner className="shrink-0" aria-label="in progress" />
        )}
        {queuedCount > 0 && (
          <Badge tone="warning">{queuedCount} queued</Badge>
        )}
        {stopSession !== null && (
          <Button
            className="ml-auto"
            size="sm"
            variant="ghost"
            title={STOP_TOOLTIP}
            disabled={stopTurn.isPending}
            onClick={() => {
              // On success the server's `turn_interrupted` clears the spinner
              // and drains the turn's local row, and its `send_dispatched`
              // moves the queued send; the mutation's refetch reconciles
              // either way. A refusal means Delta saw the turn end (or a send
              // dispatch) meanwhile, so it is explained, not left looking
              // like a dead button.
              stopTurn.mutate(stopSession, {
                onError: (err: unknown) => {
                  const title = 'Could not stop the turn';
                  if (
                    err instanceof ApiError &&
                    err.code === 'turn_not_stoppable'
                  ) {
                    showError(
                      title,
                      'The turn is no longer in progress, or a message is still being delivered to the session.',
                    );
                    return;
                  }
                  showError(
                    title,
                    err instanceof Error ? err.message : 'The request failed.',
                  );
                },
              });
            }}
          >
            Stop
          </Button>
        )}
      </div>
      {/*
        A hairline between rows, not just a gap: now that a row can be many
        lines tall, two stacked multi-line prompts run together into one block
        of text. The rows carry their own vertical padding (`py-1`) instead of
        the list's former `space-y-1`, so each line sits evenly between the two
        rows it separates rather than hugging the lower one.
      */}
      <ul className="divide-y divide-border-default">
        {entries.map((entry) => {
          switch (entry.kind) {
            case 'server': {
              // Both queued and dispatched rows carry a Cancel control. A
              // queued cancel drops the row server-side before it ever
              // touches the pane; a dispatched cancel is the user-visible
              // escape hatch for a send whose echo never arrived (Escape
              // pressed in the TUI to discard the composer buffer leaves
              // no observable signal — the server injects Escape on the
              // user's behalf and clears the row). When the server refuses
              // the cancel, the mutation's refetch reconciles the strip, but
              // a row that survives the refetch shows a Cancel button that
              // looks dead unless the refusal is explained — so a failed
              // cancel also surfaces through the app-wide error snackbar.
              const cancelButton = (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancelSend.isPending}
                  onClick={() => {
                    // The tracked local twin is normally drained by the
                    // turn-end events (`turn_completed` / `turn_interrupted`),
                    // but a cancel produces neither — the server just flips
                    // the row to `cancelled` and drops it from the open
                    // list. Drop the twin alongside the server cancel so the
                    // strip clears together rather than leaving a stuck
                    // `local` chip behind.
                    forgetLocalSend(entry.send.id);
                    cancelSend.mutate(
                      {
                        sendId: entry.send.id,
                        sessionId: entry.send.session_id,
                      },
                      {
                        onSuccess: () => {
                          // Same reconciliation for the parked-send notice,
                          // which tells the user this row is waiting for
                          // them: a cancel is broadcast as nothing at all, so
                          // without this the card would keep pointing at a row
                          // that just left the strip. Only once the server
                          // accepted — a refused cancel leaves the held row in
                          // place, and the card is the only thing saying why.
                          forgetParkedSend(
                            entry.send.session_id,
                            entry.send.id,
                          );
                        },
                        onError: (err: unknown) => {
                          const title = 'Could not cancel the send';
                          if (
                            err instanceof ApiError &&
                            err.code === 'send_not_cancellable'
                          ) {
                            // The server refused: the send already left the
                            // cancellable window (its prompt submitted or
                            // its turn is running). For a Claude session the
                            // turn is the thing to stop now, so point at the
                            // header's Stop rather than leave the user with
                            // no next step.
                            showError(
                              title,
                              providerHasTerminal === true
                                ? 'The send is no longer cancellable — its prompt has already been submitted. Use Stop to interrupt Claude.'
                                : 'The send is no longer cancellable — its prompt has already been submitted.',
                            );
                            return;
                          }
                          showError(
                            title,
                            err instanceof Error
                              ? err.message
                              : 'The request failed.',
                          );
                        },
                      },
                    );
                  }}
                >
                  Cancel
                </Button>
              );
              // A held send never auto-dispatches: the user decides.
              // Alongside the shared Cancel, the row offers an explicit Send
              // that releases it into the normal queued flow. A refused
              // release surfaces through the same snackbar path as a refused
              // cancel, so the button never reads as silently dead.
              if (
                entry.send.status === 'queued' &&
                entry.send.held_at !== null
              ) {
                return sendRow(
                  entry.key,
                  entry.send.text,
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge tone="neutral">Held — send or cancel</Badge>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={releaseSend.isPending}
                      onClick={() => {
                        releaseSend.mutate(
                          {
                            sendId: entry.send.id,
                            sessionId: entry.send.session_id,
                          },
                          {
                            onSuccess: () => {
                              // The notice asked the user to send or cancel;
                              // they sent, and the server took it. The
                              // `send_dispatched` that follows clears the
                              // notice too (and is what clears it in other
                              // clients), but that can be a whole turn away
                              // when the release only queues the row — the
                              // answer to the question is already in. A
                              // refused release (`send_not_releasable`, or a
                              // `resume_unavailable` that leaves the marker
                              // untouched) keeps the row held, so the notice
                              // has to stay: it is the only thing explaining
                              // why the row is there.
                              forgetParkedSend(
                                entry.send.session_id,
                                entry.send.id,
                              );
                            },
                            onError: (err: unknown) => {
                              const title = 'Could not send the message';
                              if (
                                err instanceof ApiError &&
                                err.code === 'send_not_releasable'
                              ) {
                                // The server refused: the row already left
                                // the releasable window (released elsewhere,
                                // or cancelled). The refetch reconciles.
                                showError(
                                  title,
                                  'The message is no longer awaiting a release — it was already sent or cancelled.',
                                );
                                return;
                              }
                              if (
                                err instanceof ApiError &&
                                err.code === 'session_hooks_unreachable'
                              ) {
                                // The row stays held; it can be sent once
                                // the session has been closed. A list that
                                // still shows the session closed (the release
                                // itself may have adopted its pane) offers
                                // Remove rather than Close, so refetch it: the
                                // fresh row brings the Close item and the
                                // lost-contact notice this message points at.
                                invalidateSessions(queryClient);
                                showError(
                                  title,
                                  "Delta lost contact with this session. Use the terminal, or choose Close in the session's menu and send again.",
                                );
                                return;
                              }
                              showError(
                                title,
                                err instanceof Error
                                  ? err.message
                                  : 'The request failed.',
                              );
                            },
                          },
                        );
                      }}
                    >
                      Send
                    </Button>
                    {cancelButton}
                  </div>,
                );
              }
              return entry.send.status === 'queued'
                ? sendRow(
                    entry.key,
                    entry.send.text,
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge tone="neutral">
                        {sessionSpawning
                          ? 'queued — sends when the session starts'
                          : 'queued — sends when idle'}
                      </Badge>
                      {cancelButton}
                    </div>,
                  )
                : sendRow(
                    entry.key,
                    entry.send.text,
                    <div className="flex shrink-0 items-center gap-1">
                      <Spinner
                        className="shrink-0"
                        label="awaiting reply"
                      />
                      {cancelButton}
                    </div>,
                  );
            }
            case 'local':
              // Accepted and already matched into the transcript; its turn is
              // still running. The header spinner already signals progress, so
              // the row carries no per-row indicator — adding one here shifted
              // the message text the moment the icon appeared. The text is
              // clamped to one line because the transcript right above already
              // shows it in full (see `clampedTextClass`).
              return sendRow(
                entry.key,
                entry.send.text,
                null,
                clampedTextClass,
              );
            case 'sending':
              if (entry.item.status === 'failed') {
                const target = entry.item.target;
                return outcomeRow({
                  key: entry.key,
                  text: entry.item.text,
                  message:
                    target.kind === 'new-session'
                      ? 'The session failed to start. Retry or dismiss it.'
                      : 'The message could not be sent.',
                  actions: (
                    <>
                      {target.kind === 'new-session' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            // Re-attempt the identical launch: the same text plus
                            // the whole configuration the target retained (chosen
                            // directory, selected launch options, provider,
                            // worktree, PR origin). Then drop the failed chip so
                            // only the fresh attempt shows — unless the user
                            // cancelled the retry's launch-trust confirmation,
                            // which started nothing.
                            void retrySpawn({
                              text: entry.item.text,
                              workdir: target.workdir,
                              launchOptionIds: target.launchOptionIds,
                              provider: target.provider,
                              worktree: target.worktree,
                              pullRequestNumber: target.pullRequestNumber,
                            }).then((started) => {
                              if (started) {
                                removeSending(entry.item.id);
                              }
                            });
                          }}
                        >
                          Retry
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => removeSending(entry.item.id)}
                      >
                        Dismiss
                      </Button>
                    </>
                  ),
                  reason: entry.item.reason,
                });
              }
              return sendRow(
                entry.key,
                entry.item.text,
                <Spinner className="shrink-0" label="sending" />,
              );
          }
        })}
      </ul>
    </div>
  );
}
