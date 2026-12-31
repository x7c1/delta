import { useCallback, useRef, useState, type FormEvent } from 'react';
import type { ThreadId } from '@delta/model';
import type { SendRequest, Thread } from '@delta/wire-gen';
import { Button } from '@delta/ui-kit';
import {
  NEW_SESSION_DRAFT_KEY,
  useComposerStore,
} from '../../store/composerStore';
import { COMPOSER_MAX_HEIGHT } from './autoGrow';
import { useAutoGrow } from './useAutoGrow';
import { useLiveStore, type NewSessionLaunch } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import { useApiClient } from '../../data/apiContext';
import {
  confirmLaunchTrust,
  type LaunchTrustConfirmation,
  NO_LAUNCH_TRUST_CONFIRMATION,
} from '../launch-trust/confirmLaunchTrust';
import { useOptionalComposerDraftTarget } from './composerDraftTarget';
import { newSessionSendBody } from './newSessionRequest';
import { FoldableQuote } from '../transcript/FoldableQuote';
import { SendButton } from './SendButton';
import { useSubmitSend } from './useSubmitSend';

/**
 * Send target for the composer:
 *
 * - `new-session`: spawns a brand-new session (`{ new_session: true, text }`).
 *   There is no thread or session id yet; drafts key off a stable sentinel.
 * - `thread`: targets the focused session's active thread. A branch origin turns
 *   the send into a branch (a new child thread); otherwise it is a plain send to
 *   the active thread. Either way, a closed (`readOnly`) session is re-opened by
 *   the backend before the send is dispatched — continuing whatever thread is in
 *   view, main or sub, rather than jumping to the session's main thread.
 */
export type ComposerMode =
  | { kind: 'new-session' }
  | {
      kind: 'thread';
      activeThread: Thread;
      readOnly: boolean;
      /**
       * True while the session is still starting (`status: 'spawning'`). Its row
       * exists — and is focusable — from the moment its first send was accepted,
       * but its launch has not bound yet, so nothing can be *dispatched* into
       * it. A plain send is still accepted: the server records it as a `queued`
       * row and types it the moment the launch binds. So Send stays enabled and
       * only the placeholder changes, to say the message waits for the session
       * rather than going out now.
       */
      spawning: boolean;
      /**
       * True when the session is open on a pane re-adopted after a restart
       * whose agent can no longer deliver hooks to the server (the session
       * row's `hooks_unreachable`). The server refuses a send there — typing
       * into the pane without its echo would interrupt the running turn and
       * submit the prompt twice — so Send is disabled and the placeholder
       * points at the lost-contact notice above, which says what to do instead
       * (use the terminal, or Close the session and send again). The draft is
       * kept, so the text can be sent after the Close.
       */
      hooksUnreachable?: boolean;
    };

export interface ComposerProps {
  mode: ComposerMode;
}

/**
 * The `composerStore.drafts` key a composer in `mode` reads and writes: the
 * active thread's id, or the new-session sentinel when no thread exists yet.
 *
 * Exported because the controls stacked around the card (the rail's
 * prompt-template button) edit the same draft, and must not re-derive the key
 * from a second copy of this rule.
 */
export function composerDraftKey(mode: ComposerMode): ThreadId {
  return mode.kind === 'thread' ? mode.activeThread.id : NEW_SESSION_DRAFT_KEY;
}

/**
 * The bottom composer: text input bound to a per-thread draft and submit wired
 * to `POST /api/sends` (via the shared submission path, which keeps the
 * send-activity strip honest). The send target depends on {@link ComposerMode}.
 */
export function Composer({ mode }: ComposerProps) {
  const submitSend = useSubmitSend();
  const client = useApiClient();
  // True while a new-session Send waits on the launch-trust check or the
  // user's answer to its confirmation; Send stays disabled so a second click
  // cannot start a second launch meanwhile.
  const [confirmingLaunch, setConfirmingLaunch] = useState(false);
  // The textarea is shared upward when the composer is mounted inside a
  // {@link ComposerDraftTargetProvider}, so the rail's prompt-template button
  // can read the caret and hand focus back after an insert. Standing alone (no
  // provider) the composer keeps its own ref and behaves exactly as before.
  const draftTarget = useOptionalComposerDraftTarget();
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = draftTarget?.textareaRef ?? localTextareaRef;

  const isNew = mode.kind === 'new-session';
  const activeThread = mode.kind === 'thread' ? mode.activeThread : null;
  const readOnly = mode.kind === 'thread' ? mode.readOnly : false;
  const spawning = mode.kind === 'thread' ? mode.spawning : false;
  const hooksUnreachable =
    mode.kind === 'thread' ? (mode.hooksUnreachable ?? false) : false;
  const draftKey: ThreadId = composerDraftKey(mode);

  const draft = useComposerStore((state) => state.drafts[draftKey] ?? '');
  const setDraft = useComposerStore((state) => state.setDraft);
  const clearDraft = useComposerStore((state) => state.clearDraft);
  const branchOrigin = useComposerStore((state) => state.branchOrigin);
  const setBranchOrigin = useComposerStore((state) => state.setBranchOrigin);
  const newSessionWorkdir = useComposerStore(
    (state) => state.newSessionWorkdir,
  );
  // A PR pick with no local clone starts the session in the repository
  // itself instead of a directory (see `ComposerState.newSessionRepository`).
  const newSessionRepository = useComposerStore(
    (state) => state.newSessionRepository?.repository ?? null,
  );
  const newSessionHasStart =
    newSessionWorkdir !== null || newSessionRepository !== null;
  const newSessionLaunchOptionIds = useComposerStore(
    (state) => state.newSessionLaunchOptionIds,
  );
  const newSessionWorktreeEnabled = useComposerStore(
    (state) => state.newSessionWorktreeEnabled,
  );
  const newSessionWorktreeStartPoint = useComposerStore(
    (state) => state.newSessionWorktreeStartPoint,
  );
  const newSessionProvider = useComposerStore(
    (state) => state.newSessionProvider,
  );
  // Where the selected directory came from. Only the PR tab produces a `pr`
  // source, and picking a directory resets it, so `kind === 'pr'` at Send time
  // is exactly "this session is being opened from a pull request".
  const newSessionWorkdirSource = useComposerStore(
    (state) => state.newSessionWorkdirSource,
  );

  const sendInFlight = useLiveStore((state) =>
    state.sending.some((item) => item.status === 'sending'),
  );
  const clearResumeUnavailable = useLiveStore(
    (state) => state.clearResumeUnavailable,
  );
  const setActiveThread = useNavStore((state) => state.setActiveThread);

  // Branching applies to the active thread whether the session is open or
  // closed: a branch send to a closed session resumes it (the backend
  // ensure-opens) and then creates the child thread, so a quote from an old
  // conversation can be picked up and drilled into.
  const branching =
    activeThread !== null &&
    branchOrigin !== null &&
    branchOrigin.parentThreadId === activeThread.id;

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const text = draft.trim();
      if (!text) {
        return;
      }

      // A fresh attempt against this session clears any stale "cannot be
      // resumed" notice up front, so a retry (e.g. after the transcript is
      // restored) does not leave the old notice showing alongside the new chip.
      if (activeThread) {
        clearResumeUnavailable(activeThread.session_id);
      }

      // A new session must start in a chosen directory or repository: the
      // server refuses a new-session send with neither. Send is disabled until
      // one is picked (`submitDisabled` below); this guard holds for every
      // submit path.
      if (isNew && !newSessionHasStart) {
        return;
      }

      // A new session's full configuration, assembled once and used twice: for
      // the request body and for the submit target that retains it, so a failed
      // launch can be retried as the identical launch. `null` for a thread
      // send, where the session already exists with its own configuration.
      //
      // The worktree request is attached only when the opt-in toggle is on AND
      // a concrete start-point has been chosen: the picker only surfaces the
      // toggle once a git-repo directory is chosen. The pending-branch sentinel
      // is filtered here (and gates the Send button below); the backend rejects
      // worktree requests without a concrete branch, so it must never reach the
      // wire.
      const start =
        newSessionWorkdir !== null
          ? { workdir: newSessionWorkdir }
          : newSessionRepository !== null
            ? { repository: newSessionRepository }
            : null;
      const launch: NewSessionLaunch | null =
        isNew && start !== null
          ? {
              ...start,
              launchOptionIds: newSessionLaunchOptionIds,
              provider: newSessionProvider,
              worktree:
                newSessionWorktreeEnabled &&
                newSessionWorktreeStartPoint.kind !== 'pending_remote_branch'
                  ? { start_point: newSessionWorktreeStartPoint }
                  : null,
              // The session's PR origin, recorded by the backend as a
              // spawn-time snapshot and rendered on the navigator card. A later
              // directory pick resets the provenance to `directory`, so it is
              // `null` again.
              pullRequestNumber:
                newSessionWorkdirSource.kind === 'pr'
                  ? newSessionWorkdirSource.number
                  : null,
              // The PR's repository, which the launch-trust confirmation
              // names (a local clone's path does not say which it is).
              ...(newSessionWorkdirSource.kind === 'pr'
                ? {
                    pullRequestRepository: {
                      owner: newSessionWorkdirSource.repo_owner,
                      name: newSessionWorkdirSource.repo_name,
                    },
                  }
                : {}),
            }
          : null;

      // A new worktree session, or one in a repository, may need the user's
      // confirmation before Claude Code's trust is pre-accepted or recorded
      // for it (see confirmLaunchTrust). Cancelling sends nothing and keeps
      // the draft.
      let confirmation: LaunchTrustConfirmation = NO_LAUNCH_TRUST_CONFIRMATION;
      if (launch) {
        setConfirmingLaunch(true);
        const decision = await confirmLaunchTrust(client, launch).finally(() =>
          setConfirmingLaunch(false),
        );
        if (!decision.proceed) {
          return;
        }
        confirmation = decision;
      }
      clearDraft(draftKey);

      // Build the send target. A branch carries the semantic parent; otherwise
      // it is a plain send to the active thread. Both target the active thread
      // regardless of open/closed — for a closed session the backend
      // ensure-opens (resumes) it before dispatching, so continuing a sub-thread
      // stays on that sub-thread instead of jumping to the session's main thread.
      let body: SendRequest;
      if (launch) {
        body = newSessionSendBody(text, launch, confirmation);
      } else if (branching) {
        body = {
          thread_id: activeThread!.id,
          text,
          semantic_parent_uuid: branchOrigin.semanticParentUuid,
          locator_quote: branchOrigin.locatorQuote,
        };
      } else {
        body = { thread_id: activeThread!.id, text };
      }

      try {
        const send = await submitSend({
          target: launch
            ? { kind: 'new-session', ...launch }
            : {
                kind: 'thread',
                sessionId: activeThread!.session_id,
                threadId: activeThread!.id,
              },
          text,
          body,
        });
        // Picker selections are reset by TranscriptPane's leave-effect when the
        // new-session state is left; doing it here would briefly uncheck the
        // boxes in place before the screen unmounts.
        if (branching) {
          // The backend created a fresh child thread for this branch send and
          // returns its id; drill into it. The pending chip needs no re-keying:
          // the accepted send already carries the child thread id.
          setActiveThread(send.thread_id);
          setBranchOrigin(null);
        }
      } catch {
        // The submission path already surfaced the failure (a recoverable
        // failed chip, or the resume-unavailable notice); nothing more to do.
      }
    },
    [
      draft,
      draftKey,
      isNew,
      activeThread,
      branching,
      branchOrigin,
      newSessionWorkdir,
      newSessionRepository,
      newSessionHasStart,
      newSessionLaunchOptionIds,
      newSessionWorktreeEnabled,
      newSessionWorktreeStartPoint,
      newSessionProvider,
      newSessionWorkdirSource,
      clearDraft,
      client,
      submitSend,
      setBranchOrigin,
      setActiveThread,
      clearResumeUnavailable,
    ],
  );

  // Auto-grow the textarea with its content up to a cap, then scroll
  // internally. Keyed on the controlled `draft` so it grows as you type, shrinks
  // back when text is deleted, and resets to the min height after a submit
  // clears the draft. The measurement is coalesced into one animation frame per
  // burst so a keystroke never forces a synchronous reflow before paint (see
  // {@link useAutoGrow}).
  useAutoGrow(textareaRef, draft);

  const placeholder = isNew
    ? 'Message to start a new session…'
    : // A session that cannot take sends at all says so first: no other
      // wording would be true of it.
      hooksUnreachable
      ? 'Delta lost contact with this session — see the notice above…'
      : // The starting state outranks every other wording, branching included:
        // whatever the user meant to send waits for the launch rather than
        // going out now.
        spawning
        ? 'Message sends when the session is ready…'
      : branching
        ? 'Ask a follow-up on the selected text…'
        : readOnly
          ? 'Send to resume this closed session…'
          : // Prefix the thread title with `#` (Slack/Discord style) so it reads as
            // an addressable target — "Message #main" / "Message #foobar" — rather
            // than the verb running straight into a bare word.
            `Message ${activeThread?.title ? `#${activeThread.title}` : ''}…`;

  // Single source of truth for "Send is not ready" — used both on the Send
  // button's `disabled` and as the Cmd/Ctrl+Enter shortcut guard, so the
  // keyboard path cannot bypass gates the button enforces:
  //   - empty draft
  //   - a send is already in-flight, or a new session's launch-trust
  //     confirmation is still being checked or answered
  //   - a new session must start in a chosen directory or repository
  //     (selection mandatory)
  //   - if the worktree toggle is on, the start-point must be a concrete
  //     value: `pending_remote_branch` means the Other-remote-branch picker
  //     was opened but no branch was picked yet, and the backend rejects
  //     worktree requests without a concrete branch.
  //   - the session lost contact with its agent's hooks: the server refuses
  //     the send (`session_hooks_unreachable`), and the notice above says how
  //     to get it back
  // A still-starting session is deliberately NOT a gate: the server accepts a
  // plain send there as a `queued` row and dispatches it when the launch binds,
  // so holding the user at a disabled button through a minute-long checkout
  // would withhold something that works.
  const submitDisabled =
    draft.trim().length === 0 ||
    sendInFlight ||
    confirmingLaunch ||
    hooksUnreachable ||
    (isNew && !newSessionHasStart) ||
    (isNew &&
      newSessionWorktreeEnabled &&
      newSessionWorktreeStartPoint.kind === 'pending_remote_branch');

  return (
    <form onSubmit={submit} className="space-y-2">
      {branching && (
        <div className="flex items-start justify-between gap-2 rounded-sm border border-accent/30 bg-accent/10 px-2 py-1 text-caption">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium text-accent">
              Branch from selected text
            </span>
            {/* Scrolls once unfolded, so a long quote cannot push the
                composer off screen. */}
            <span className="max-h-40 overflow-y-auto">
              <FoldableQuote
                quote={branchOrigin?.locatorQuote ?? ''}
                className="italic text-fg-muted"
                data-testid="composer-branch-quote"
              />
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setBranchOrigin(null)}
            aria-label="Cancel branch"
          >
            ✕
          </Button>
        </div>
      )}
      {/* The textarea spans the full width; the round submit button is overlaid
          in the bottom-right corner. The textarea reserves right padding (`pr-10`)
          so typed text never slides under the button — just past its 32px (`w-8`)
          footprint, leaving a small gap rather than a wide empty margin. The
          button sticks to the bottom so it stays anchored as the textarea
          auto-grows. */}
      <div className="relative">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(event) => setDraft(draftKey, event.target.value)}
          // Record that the caret has actually been placed here at least once —
          // see {@link ComposerDraftTarget.everFocusedRef} for what reads it.
          onFocus={() => {
            if (draftTarget) {
              draftTarget.everFocusedRef.current = true;
            }
          }}
          placeholder={placeholder}
          rows={2}
          // Auto-grow replaces the manual `resize-y` handle: the height is driven
          // by the effect above (content height clamped to [min, cap]). The cap
          // is also set inline as a hard ceiling so the textarea can never exceed
          // it before the effect runs. `overflow-y` is toggled by the effect, so
          // it scrolls internally only once the content passes the cap.
          style={{ maxHeight: `${COMPOSER_MAX_HEIGHT}px` }}
          // The textarea is borderless and transparent: the enclosing composer
          // card (see TranscriptPane's bottom layer) supplies the visual
          // boundary, so a border here would double up with it. Its own left
          // padding is kept small (`pl-0.5`) because the card already pads
          // `px-3`: together they give the text a 14px left inset that matches
          // its 14px top inset (card `py-2` + the textarea's `py-1.5`), rather
          // than the lopsided 20px the card-default `pl-2` would stack up to.
          // `block` keeps the bottom inset the same: an inline textarea leaves
          // room for a line's descenders under it. The board's comment input
          // has this box's height and insets, so that the two line up side by
          // side (see `CommentReply`).
          className="block min-h-10 w-full resize-none bg-transparent py-1.5 pl-0.5 pr-10 text-body focus:outline-hidden"
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.metaKey || event.ctrlKey) &&
              !submitDisabled
            ) {
              void submit(event);
            }
          }}
        />
        <SendButton
          type="submit"
          aria-label="Send"
          disabled={submitDisabled}
          title={
            hooksUnreachable
              ? 'Delta lost contact with this session — see the notice above'
              : undefined
          }
        />
      </div>
    </form>
  );
}
