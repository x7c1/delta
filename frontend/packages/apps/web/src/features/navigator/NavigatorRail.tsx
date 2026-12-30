import { useRef, type PointerEventHandler } from 'react';
import type { SessionListItem } from '@delta/wire-gen';
import { useListedSessionThreads } from '@delta/api-client';
import { Spinner, cn } from '@delta/ui-kit';
import { useApiClient } from '../../data/apiContext';
import { isStartingStatus } from '../../data/sessionStatus';
import { noticeOf, threadIsRunning, useLiveStore } from '../../store/liveStore';
import { useNavStore } from '../../store/navStore';
import { NavigatorToggle } from './NavigatorToggle';
import { RailFooter } from './RailFooter';
import { repositoryName, sessionName } from './sessionNames';
import { useNavigatorOrder } from './useNavigatorOrder';
import { useRevealOpenedSession } from './useRevealOpenedSession';

/** The rail's width: Tailwind's `w-12`. */
export const RAIL_WIDTH = '3rem';

/**
 * What stands in for the navigator while it is collapsed: a narrow column with
 * one tile per session, so the sessions that need the reader stay in view.
 *
 * A tile carries the first letter of its repository and, at its corner, the one
 * state that matters most: waiting for the reader (a permission, an answer to
 * a question, or the confirmation of its branch's agent settings before it
 * starts), then starting or running, then finished while away. Unlike a session card, whose thread tree shows the sub-threads'
 * own spinners, a tile covers every thread of its session.
 *
 * The tiles are in the session list's order (see `navigatorOrder`): the open
 * sessions in the order they were opened, so a session just started or resumed
 * gets a tile below every open one and the tiles already there keep their
 * places, scrolled into view when the column overflows. Closed sessions follow
 * and are left out unless focused, unread or waiting for the reader.
 *
 * A tile click reopens the thread the session was left on (see
 * `lastThreadBySession` in `navStore`), as the session switch shortcut does:
 * the rail has no sub-thread rows to go back to, whereas a card in the
 * expanded list has them right below it and opens main.
 */
export function NavigatorRail({
  sessions,
  listShown,
  onFooterEnter,
  onFooterLeave,
}: {
  sessions: readonly SessionListItem[];
  /** Whether the list floats beside the rail now. */
  listShown: boolean;
  onFooterEnter: PointerEventHandler;
  onFooterLeave: PointerEventHandler;
}) {
  const order = useNavigatorOrder(sessions);
  const tiles = useRef<HTMLUListElement>(null);
  useRevealOpenedSession(order, (index) => {
    const id = order.rows[index].session.id;
    const tile = Array.from(
      tiles.current?.querySelectorAll<HTMLElement>('[data-session-id]') ?? [],
    ).find((element) => element.dataset.sessionId === id);
    // jsdom has no `scrollIntoView`.
    tile?.scrollIntoView?.({ block: 'nearest' });
  });
  return (
    <nav
      aria-label="Sessions"
      data-testid="navigator-rail"
      className="flex h-full w-12 flex-col items-center border-r border-border-default bg-surface"
    >
      {/* The list's header at the rail's width: as high, with the toggle as
          far in. */}
      <div className="flex h-11 w-full shrink-0 items-center border-b border-border-default pl-2">
        <NavigatorToggle />
      </div>
      <ul
        ref={tiles}
        className="scrollbar-none flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto pl-px pt-1.5"
      >
        {order.rows.map((item) => (
          <RailTile key={item.session.id} item={item} />
        ))}
      </ul>
      <RailFooter
        sessions={sessions}
        listShown={listShown}
        onPointerEnter={onFooterEnter}
        onPointerLeave={onFooterLeave}
      />
    </nav>
  );
}

function RailTile({ item }: { item: SessionListItem }) {
  const id = item.session.id;
  const client = useApiClient();
  const threads = useListedSessionThreads(client, id, item.threads);
  const focused = useNavStore((state) => state.focusedSessionId === id);
  const switchSessionToLastThread = useNavStore((state) => state.switchSessionToLastThread);
  const permission = useLiveStore((state) => noticeOf(state.notices, id, 'permission') !== null);
  const question = useLiveStore((state) => noticeOf(state.notices, id, 'question') !== null);
  // A launch stopped to ask about its branch's agent settings: the row carries
  // the question while it waits.
  const agentSettings = item.agent_settings_confirmation !== null;
  const running = useLiveStore((state) =>
    threads.some((thread) =>
      threadIsRunning(state.runningThreads[id], state.runningSubagents[id], thread.id),
    ),
  );
  const holdsUnread = useLiveStore((state) =>
    threads.some((thread) => (state.unread[thread.id] ?? 0) > 0),
  );
  const unread = holdsUnread && !focused;
  const starting = isStartingStatus(item.session.status);
  if (
    !item.open &&
    !starting &&
    !focused &&
    !unread &&
    !permission &&
    !question &&
    !agentSettings
  ) {
    return null;
  }
  const repository = repositoryName(item);
  const name = sessionName(item);
  const state = permission
    ? 'awaiting permission'
    : question
      ? 'awaiting an answer'
      : agentSettings
        ? 'awaiting confirmation'
        : starting
          ? 'starting'
          : running
            ? 'running'
            : unread
              ? 'unread'
              : null;
  return (
    <li data-session-id={id}>
      <button
        type="button"
        data-state={state ?? undefined}
        aria-current={focused || undefined}
        aria-label={`${name}, ${repository}${state === null ? '' : `, ${state}`}`}
        title={`${name}\n${repository}${state === null ? '' : `\n${state}`}`}
        onClick={() => switchSessionToLastThread(id, item.main_thread_id)}
        className={cn(
          'relative flex h-8 w-8 items-center justify-center rounded-md border text-secondary font-medium uppercase transition-colors',
          focused
            ? 'border-accent-disabled bg-accent/10 text-accent ring-1 ring-accent-disabled'
            : 'border-border-default bg-surface-elevated text-fg-muted hover:border-border-strong hover:text-fg',
          !item.open && !starting && 'opacity-60',
        )}
      >
        {[...repository][0]}
        {state !== null && (
          <span
            aria-hidden
            className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-surface"
          >
            {permission || question || agentSettings ? (
              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-warning text-[10px] font-bold leading-none text-surface">
                !
              </span>
            ) : state === 'unread' ? (
              <span className="h-2.5 w-2.5 rounded-full bg-accent" />
            ) : (
              <Spinner />
            )}
          </span>
        )}
      </button>
    </li>
  );
}
