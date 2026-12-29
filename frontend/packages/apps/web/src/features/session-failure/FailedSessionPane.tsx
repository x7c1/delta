import type { SessionListItem } from '@delta/wire-gen';
import {
  ApiError,
  useDeleteSessionMutation,
  useSessionSendsQuery,
} from '@delta/api-client';
import { Badge, Button } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { useNewSessionSend } from '../composer/useNewSessionSend';
import { useSubmitSend } from '../composer/useSubmitSend';
import { newSessionLaunchOf, useLiveStore } from '../../store/liveStore';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { useNotificationStore } from '../../store/notificationStore';

export interface FailedSessionPaneProps {
  /** The failed session's list row — the whole of what is known about it. */
  item: SessionListItem;
}

/**
 * The screen of a session whose launch never bound.
 *
 * There is no conversation to show and no composer: nothing bound, nothing was
 * ingested, and a send here would be asking to resume a session that never
 * started. So the pane renders in the transcript's place rather than as a
 * notice above a composer.
 *
 * Both of the things it shows — `session.failure_reason` and the session's
 * still-open sends — come from the server rather than from this browser's
 * memory, so a failure survives a reload and is readable in a tab that never
 * started the launch. An ending that named no cause (a launch that simply
 * exited, a resume that never became ready) is said to be unexplained rather
 * than left blank.
 *
 * **Retry** re-sends the first prompt as the identical launch, then carries
 * every send queued behind it over to the new session, in order, as plain sends
 * the new session queues until its agent is up — so nothing the user typed is
 * lost — and only then removes this row, so a successful retry leaves one
 * session rather than a live one beside a dead duplicate. If one of those sends
 * is refused, this row stays with every send still on it, and Retry is
 * withdrawn from it, since the new session already holds the first prompt and
 * the sends before the refused one. Retry needs the launch configuration — the
 * launch-option ids and the worktree request, which no row records — and that
 * lives only in this browser's spawn registry, so Retry is offered exactly when
 * this window is the one that started the launch. After a reload, or in
 * another tab, **Remove** is offered alone and the new-session screen is where
 * a fresh launch is configured.
 */
export function FailedSessionPane({ item }: FailedSessionPaneProps) {
  const client = useApiClient();
  const sessionId = item.session.id;
  const sendsQuery = useSessionSendsQuery(client, sessionId);
  const deleteSession = useDeleteSessionMutation(client);
  const retrySpawn = useNewSessionSend();
  const submitSend = useSubmitSend();
  const clearSpawn = useLiveStore((state) => state.clearSpawn);
  const setFocusedSession = useNavStore((state) => state.setFocusedSession);
  const showError = useNotificationStore((state) => state.showError);

  // The launch this browser started, kept for its configuration alone (see
  // `SpawnItem.status`). Absent after a reload, and in every other tab.
  const spawn = useLiveStore((state) =>
    state.spawns.find(
      (candidate) =>
        candidate.sessionId === sessionId && candidate.status === 'failed',
    ),
  );

  // Everything the session accepted and never delivered, oldest first — the
  // server's own open-send list, which for a failed session is exactly the set
  // of messages that never reached an agent.
  const undelivered = sendsQuery.data?.sends ?? [];

  // The user asked for this ending: they closed the session while it was still
  // starting. It is not a breakage, so it is worded and toned as the thing that
  // happened. `cancelled` is only known to the window that saw the event; a
  // reload reads the persisted reason, which names the close in its own words.
  const cancelled = spawn?.cancelled === true;

  const remove = (onSuccess?: () => void) =>
    deleteSession.mutate(sessionId, {
      onSuccess: () => {
        clearSpawn(sessionId);
        onSuccess?.();
      },
      onError: (error: unknown) => {
        showError(
          'Could not remove the session',
          error instanceof ApiError || error instanceof Error
            ? error.message
            : 'The request failed.',
        );
      },
    });

  return (
    // Two boxes, not one: the outer is the scroll container and the centring
    // happens inside it, on a `min-h-full` box that simply grows when the card
    // is taller than the pane. Centring on the scroll container itself splits a
    // tall card's overflow evenly above and below, and the half above cannot be
    // scrolled to — which would put the heading and the reason (the one thing
    // the user came here to read) permanently out of reach behind a long
    // undelivered prompt.
    <div className="h-full overflow-y-auto" data-testid="failed-session-pane">
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="w-full max-w-xl space-y-4 rounded-lg border border-border-default bg-surface p-5 shadow-md">
          <div className="flex items-center gap-2">
            <Badge tone={cancelled ? 'neutral' : 'warning'}>
              {cancelled ? 'cancelled' : 'failed'}
            </Badge>
            <h2 className="text-body font-medium text-fg">
              {cancelled
                ? 'This launch was cancelled.'
                : 'This session never started.'}
            </h2>
          </div>

          {/* `whitespace-pre-wrap`, because the reason is multi-line whenever
              the watchdog quoted what the pane was showing: a headline, a
              blank line, then a verbatim block of a TUI's last lines (the
              contract is in `docs/guides/api/live-channels.md`, under
              `spawn_failed`). Folded onto one line, the captured screen the
              user came here to read is box-drawing rubble.

              `font-mono` for the same capture: it is a terminal screen, a box
              drawn out of box-drawing characters whose every glyph is one cell
              wide, so in the proportional UI face each row's closing `│` lands
              somewhere else and the box falls apart. The reason is not always
              a capture — a plain sentence in mono is merely a little unusual,
              and the capture is the case worth getting right. `text-code`
              rides along because that is the size this app pairs `font-mono`
              with everywhere (the rationale is with the token in
              `src/index.css`: mono reads optically larger than the sans at the
              same nominal size). */}
          <p
            className="whitespace-pre-wrap wrap-break-word font-mono text-code text-fg-muted"
            data-testid="failed-session-reason"
          >
            {item.session.failure_reason ??
              'Delta did not hear why — the launch went quiet before it reported anything.'}
          </p>

          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption text-fg-subtle">
            <dt>Directory</dt>
            <dd className="min-w-0 break-all text-fg-muted">{item.session.cwd}</dd>
            {item.session.repository_display_name !== null && (
              <>
                <dt>Repository</dt>
                <dd className="min-w-0 break-all text-fg-muted">
                  {item.session.repository_display_name}
                </dd>
              </>
            )}
            {item.session.branch_at_launch !== null && (
              <>
                <dt>Branch</dt>
                <dd className="min-w-0 break-all text-fg-muted">
                  {item.session.branch_at_launch}
                </dd>
              </>
            )}
          </dl>

          {undelivered.length > 0 && (
            <div className="space-y-1">
              <p className="text-caption text-fg-subtle">
                {undelivered.length === 1
                  ? 'This message was never delivered:'
                  : 'These messages were never delivered:'}
              </p>
              <ul className="space-y-1">
                {undelivered.map((send) => (
                  <li
                    key={send.id}
                    className="whitespace-pre-wrap wrap-break-word rounded-sm border border-border-default bg-surface-elevated px-2 py-1.5 text-caption text-fg"
                    data-testid="failed-session-prompt"
                  >
                    {send.text}
                  </li>
                ))}
              </ul>
              {/* What becomes of the text above, said before the user picks
                  an action rather than discovered afterwards. Remove deletes
                  the row these sends hang off, and nothing catches them, so
                  this screen is the last moment the user can act on them.
                  Retry sends them all again, in order, to the session it
                  starts, so nothing is lost; it is said only when there is
                  more than the first prompt, which plainly goes again. */}
              {(!spawn || undelivered.length > 1) && (
                <p
                  className="text-caption text-fg-subtle"
                  data-testid="failed-session-undelivered-fate"
                >
                  {spawn
                    ? 'Retry sends them all again, in this order, to the session it starts. Remove deletes this session, and this text with it.'
                    : 'Remove deletes this session, and this text with it — copy anything you still need.'}
                </p>
              )}
            </div>
          )}

          {/* Retry waits for this list (it carries what is on it), so a
              list that could not be read would hold Retry back with no word
              of why, and hide the very text Remove would delete. */}
          {sendsQuery.isError && sendsQuery.data === undefined && (
            <div
              className="flex items-center gap-2"
              data-testid="failed-session-sends-error"
            >
              <p className="text-caption text-danger">
                Could not load the messages this session never delivered:{' '}
                {sendsQuery.error instanceof Error
                  ? sendsQuery.error.message
                  : 'the request failed'}
                . Retry waits until they load.
              </p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void sendsQuery.refetch()}
              >
                Load again
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2">
            {spawn && (
              <Button
                size="sm"
                variant="secondary"
                // Retry carries the sends behind the first prompt over from
                // the list above, then removes this row: pressed before that
                // list has loaded, it would carry nothing and remove them all.
                disabled={sendsQuery.data === undefined}
                onClick={() => {
                  // Move to the new-session screen first: that is the one place
                  // the workspace hands a fresh spawn's focus over from, so the
                  // retry lands the user in the session it starts (see
                  // `WorkspaceScreen`). Doing it before the POST leaves also
                  // means the removal below is no longer removing the focused
                  // session, so nothing races to reconcile focus a second time.
                  setFocusedSession(NEW_SESSION_FOCUS);
                  // The same request the launch was started with, `workdir`
                  // or `repository` alike: a session started from a repository
                  // retries from the repository (cloning it again when the
                  // clone never landed), never from the clone's path. Only the
                  // first prompt rides on it; the sends queued behind it are
                  // carried over once the new session exists. Read now, from
                  // the server's own list, oldest first.
                  const behind = undelivered.filter(
                    (send) => send.id !== spawn.firstSendId,
                  );
                  void retrySpawn(
                    { text: spawn.text, ...newSessionLaunchOf(spawn) },
                    async (accepted) => {
                      // How many of `behind` the new session accepted, to
                      // say what it holds if one is refused.
                      let carried = 0;
                      // One at a time, each after the one before was
                      // accepted, so the new session queues them in order
                      // behind its first prompt.
                      try {
                        for (const send of behind) {
                          await submitSend({
                            target: {
                              kind: 'thread',
                              sessionId: accepted.session_id,
                              threadId: accepted.thread_id,
                            },
                            text: send.text,
                            body: {
                              thread_id: accepted.thread_id,
                              text: send.text,
                              // A quote the send was made with goes with it.
                              ...(send.locator_quote === null
                                ? {}
                                : { locator_quote: send.locator_quote }),
                            },
                          });
                          carried += 1;
                        }
                      } catch (error) {
                        // The failed chip keeps the text that was refused;
                        // this row keeps every send, carried or not, so it
                        // stays for the user to see what did not go. Retry is
                        // withdrawn from it: the new session already holds
                        // the first prompt and what was carried, so a second
                        // Retry would start a third session and send those
                        // again.
                        clearSpawn(sessionId);
                        showError(
                          'Could not carry every message over',
                          `${
                            error instanceof Error
                              ? error.message
                              : 'the request failed'
                          } — the new session has ${
                            carried === 0
                              ? 'only the first message'
                              : `the first ${carried + 1} messages`
                          }, and the failed session is kept with all of its messages.`,
                        );
                        return;
                      }
                      // The retry supersedes this row; leaving it would show
                      // the new session beside a dead duplicate of itself.
                      remove();
                    },
                  ).then((started) => {
                    // A retry the user cancelled at its launch-trust
                    // confirmation started nothing, so the row stays — and
                    // focus returns to it rather than leaving the user on an
                    // empty new-session screen.
                    if (!started) {
                      setFocusedSession(sessionId);
                    }
                  });
                }}
              >
                Retry
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => remove()}>
              Remove
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
