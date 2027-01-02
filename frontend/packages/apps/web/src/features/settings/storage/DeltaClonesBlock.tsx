import { useId, useRef, useState } from 'react';
import {
  ApiError,
  useRemoveStorageDeltaCloneMutation,
  useStorageDeltaCloneSizesQuery,
  useStorageDeltaClonesQuery,
} from '@delta/api-client';
import type {
  RemoveDeltaCloneResponse,
  StorageDeltaClone,
  StorageDeltaCloneSession,
  StorageDeltaCloneSize,
} from '@delta/wire-gen';
import { Button, Spinner } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import { nameOfSession } from '../../navigator/sessionNames';
import { cloneKeepReasonText } from './cloneRemovalText';
import { ConfirmPanel } from './ConfirmPanel';
import { CopyButton, errorMessage, PathText, Size } from './StorageParts';

/**
 * Storage block: the repositories Delta cloned into its home
 * (`<home>/repos/<owner>/<repo>`), each with its path, its size on disk, and
 * a Remove control — or, for a clone that cannot be removed now, the control
 * held back with why, naming the sessions that use it when that is why.
 *
 * Removing a session never removes its clone, because something outside
 * Delta (a symlink, a setting, a script) may refer to it, and nothing can find
 * every such reference; this is where the user removes one. The confirmation
 * says so, and that files git ignores go too. The server checks every
 * condition again before it removes, so a clone that became used meanwhile is
 * kept and the panel says why.
 *
 * The sizes come from a request of their own, so the list shows before a
 * large clone has been measured. `active` gates both fetches to while the
 * Storage category is shown.
 */
export function DeltaClonesBlock({ active }: { active: boolean }) {
  const client = useApiClient();
  const clonesQuery = useStorageDeltaClonesQuery(client, active);
  const sizesQuery = useStorageDeltaCloneSizesQuery(client, active);
  // What the last removal came to, once its row has gone with the refetch.
  const [result, setResult] = useState<string | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);

  const sizeOf = (path: string): SizeState => {
    if (sizesQuery.isPending) {
      return { kind: 'measuring' };
    }
    if (sizesQuery.isError) {
      return { kind: 'unknown', error: errorMessage(sizesQuery.error) };
    }
    const size = sizesQuery.data?.sizes.find((entry) => entry.path === path);
    return size === undefined ? { kind: 'unknown', error: null } : fromEntry(size);
  };

  return (
    <section className="flex flex-col gap-2" data-testid="storage-delta-clones">
      <div>
        <h4 className="text-secondary font-medium text-fg">Clones of repositories</h4>
        <p className="text-caption text-fg-muted">
          The repositories Delta cloned into its home to start sessions on.
          Removing a session never removes its clone, since something outside
          Delta may refer to it; remove one here once nothing needs it.
        </p>
      </div>
      {result !== null && (
        <p
          ref={resultRef}
          tabIndex={-1}
          role="status"
          className="text-caption text-fg-muted focus:outline-hidden"
          data-testid="storage-delta-clones-result"
        >
          {result}
        </p>
      )}
      {clonesQuery.isPending ? (
        <div className="flex justify-center py-2">
          <Spinner label="loading clones" />
        </div>
      ) : clonesQuery.isError ? (
        <div className="flex items-center gap-2 text-caption text-fg-muted">
          <p data-testid="storage-delta-clones-error">
            Could not list Delta&apos;s clones of repositories: {errorMessage(clonesQuery.error)}
          </p>
          <Button size="sm" variant="secondary" onClick={() => clonesQuery.refetch()}>
            Retry
          </Button>
        </div>
      ) : clonesQuery.data.clones.length === 0 ? (
        <p className="text-caption text-fg-subtle" data-testid="storage-no-delta-clones">
          Delta holds no clone of a repository.
        </p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="storage-delta-clone-list">
          {clonesQuery.data.clones.map((clone) => (
            <CloneRow
              key={clone.path}
              clone={clone}
              size={sizeOf(clone.path)}
              onSettled={(text) => {
                setResult(text);
                // The row, and the focus in its panel, go with the refetch.
                requestAnimationFrame(() => resultRef.current?.focus());
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** What is known of a clone's size while its row is shown. */
type SizeState =
  | { kind: 'measuring' }
  | { kind: 'known'; bytes: number }
  | { kind: 'unknown'; error: string | null };

function fromEntry(size: StorageDeltaCloneSize): SizeState {
  return size.bytes === null
    ? { kind: 'unknown', error: size.error }
    : { kind: 'known', bytes: size.bytes };
}

function SizeText({ size }: { size: SizeState }) {
  switch (size.kind) {
    case 'known':
      return <Size bytes={size.bytes} />;
    case 'measuring':
      return <span className="shrink-0 text-caption text-fg-subtle">Measuring…</span>;
    case 'unknown':
      return (
        <span className="shrink-0 text-caption text-fg-subtle" title={size.error ?? undefined}>
          Size unknown
        </span>
      );
  }
}

/** Why a clone cannot be removed, after "Cannot be removed:". */
function blockedText(clone: StorageDeltaClone): string | null {
  const reason = clone.removal_blocked_reason;
  if (reason === null) {
    return null;
  }
  if (reason === 'failed') {
    const detail = clone.removal_blocked_detail;
    return `checking it failed${detail ? `: ${detail}` : ''}`;
  }
  return cloneKeepReasonText(reason, clone.removal_blocked_detail);
}

/** How many of the sessions that use a clone its row names before "and N more". */
export const SHOWN_CLONE_SESSIONS = 3;

/** How a session that uses a clone is marked after its name; open ones are not. */
const CLONE_SESSION_MARK: Record<StorageDeltaCloneSession['state'], string | null> = {
  open: null,
  closed: 'closed',
  waiting: 'waiting for the clone',
};

/** A session that uses a clone as the row names it: its name, then its mark. */
function cloneSessionText(session: StorageDeltaCloneSession): string {
  const mark = CLONE_SESSION_MARK[session.state];
  return mark === null ? nameOfSession(session) : `${nameOfSession(session)} (${mark})`;
}

/**
 * The sessions that keep a clone, as the server found them in the same check
 * that blocks the removal: the first {@link SHOWN_CLONE_SESSIONS} by name,
 * closed and waiting ones marked, then how many more there are.
 */
function CloneSessions({
  repository,
  sessions,
}: {
  repository: string;
  sessions: StorageDeltaCloneSession[];
}) {
  const shown = sessions.slice(0, SHOWN_CLONE_SESSIONS);
  const rest = sessions.length - shown.length;
  return (
    <div className="flex flex-col gap-0.5 text-caption text-fg-muted">
      <ul
        aria-label={`Sessions that use the clone of ${repository}`}
        className="flex flex-col gap-0.5"
        data-testid="storage-delta-clone-sessions"
      >
        {shown.map((session) => {
          const mark = CLONE_SESSION_MARK[session.state];
          return (
            <li key={session.id} data-testid="storage-delta-clone-session">
              <span className="font-mono text-code text-fg">{nameOfSession(session)}</span>
              {mark !== null && <span> ({mark})</span>}
            </li>
          );
        })}
        {rest > 0 && (
          <li data-testid="storage-delta-clone-sessions-rest">
            and {rest} more {rest === 1 ? 'session' : 'sessions'}
          </li>
        )}
      </ul>
      {sessions.some((session) => session.state === 'closed') && (
        <p>A closed session counts too: it can be resumed in this clone until it is removed.</p>
      )}
    </div>
  );
}

/** The server's refusal of a path that is not one of Delta's clones any more. */
function isNotADeltaClone(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'not_a_delta_clone';
}

/** What the panel says when the removal did not go through. */
function failureText(error: unknown): string {
  if (isNotADeltaClone(error)) {
    return "It is no longer one of Delta's clones.";
  }
  return errorMessage(error);
}

/** What the block says once a clone is removed. */
function removedText(clone: StorageDeltaClone, response: RemoveDeltaCloneResponse): string {
  const trust = response.trust_entry_kept;
  return `Removed the clone of ${clone.repository}.${
    trust !== null ? ` Its Claude Code trust entry could not be forgotten: ${trust}.` : ''
  }`;
}

function CloneRow({
  clone,
  size,
  onSettled,
}: {
  clone: StorageDeltaClone;
  size: SizeState;
  /**
   * The removal ended in a way that takes the row away with the refetch —
   * removed, or refused as no longer one of Delta's clones — with what the
   * block is to say in its place.
   */
  onSettled: (text: string) => void;
}) {
  const client = useApiClient();
  const remove = useRemoveStorageDeltaCloneMutation(client);
  const [confirming, setConfirming] = useState(false);
  const [kept, setKept] = useState<string | null>(null);
  // Wraps the Remove button alone, which takes the focus back on a cancel.
  const openerRef = useRef<HTMLSpanElement>(null);
  const blocked = blockedText(clone);
  const reasonId = useId();
  const sessionsId = useId();
  // The row names only the first few sessions; the disabled Remove button's
  // description names every one, so a screen reader hears who keeps the clone
  // as it reaches the button.
  const describedBy =
    blocked === null
      ? undefined
      : clone.sessions.length > 0
        ? `${reasonId} ${sessionsId}`
        : reasonId;

  const cancel = () => {
    setConfirming(false);
    setKept(null);
    remove.reset();
  };
  const confirm = () => {
    setKept(null);
    remove.mutate(
      { path: clone.path },
      {
        onSuccess: (response) => {
          if (response.removed) {
            setConfirming(false);
            onSettled(removedText(clone, response));
          } else if (response.kept_reason !== null) {
            // `failed` here may be the check or the removal itself.
            setKept(`Kept: ${cloneKeepReasonText(response.kept_reason, response.detail)}.`);
          }
        },
        onError: (error) => {
          if (isNotADeltaClone(error)) {
            // The refetch drops the row, and its panel's message with it.
            setConfirming(false);
            onSettled(
              `Nothing was removed: ${clone.path} is no longer one of Delta's clones.`,
            );
          }
        },
      },
    );
  };

  return (
    <li
      className="flex flex-col gap-1 rounded-lg border border-border-default px-3 py-2"
      data-testid="storage-delta-clone"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-code text-fg">
          {clone.repository}
        </span>
        <SizeText size={size} />
        {!confirming && (
          <span ref={openerRef} className="contents">
            <Button
              size="sm"
              variant="ghost"
              className="shrink-0"
              onClick={() => setConfirming(true)}
              disabled={blocked !== null}
              aria-label={`Remove the clone of ${clone.repository}`}
              aria-describedby={describedBy}
            >
              Remove
            </Button>
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <PathText value={clone.path} />
        <CopyButton value={clone.path} label={`clone path ${clone.repository}`} />
      </div>
      {blocked !== null && (
        <p
          id={reasonId}
          className="text-caption text-fg-muted"
          data-testid="storage-delta-clone-blocked"
        >
          Cannot be removed: {blocked}.
        </p>
      )}
      {blocked !== null && clone.sessions.length > 0 && (
        <p id={sessionsId} className="sr-only" data-testid="storage-delta-clone-sessions-described">
          {`Used by ${clone.sessions.map(cloneSessionText).join(', ')}.`}
        </p>
      )}
      {clone.sessions.length > 0 && (
        <CloneSessions repository={clone.repository} sessions={clone.sessions} />
      )}
      {confirming && (
        <ConfirmPanel
          confirmLabel="Remove clone"
          onConfirm={confirm}
          onCancel={cancel}
          // A clone the server kept has been refetched with its reason; there
          // is nothing left to confirm.
          confirmDisabled={kept !== null || blocked !== null}
          pending={remove.isPending}
          error={remove.isError ? failureText(remove.error) : kept}
          testId="storage-delta-clone-confirm"
          returnFocusTo={openerRef}
        >
          <p>
            Remove the clone of <span className="font-mono">{clone.repository}</span> at{' '}
            <span className="font-mono">{clone.path}</span>?
          </p>
          <p className="text-warning">
            Anything that refers to this path — symlinks, settings, scripts — will
            break.
          </p>
          <p>
            Files git ignores are removed too.
            {clone.has_ignored_files &&
              ' This clone has some, such as build output or local settings.'}
          </p>
        </ConfirmPanel>
      )}
    </li>
  );
}
