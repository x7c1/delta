import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import {
  SESSION_ID,
  createMockApi,
  mockBoardRevision,
  type MockCommentThread,
} from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import {
  board,
  click,
  deliverBoardChanged,
  drawingReady,
  flowNode,
  node,
  recordThreadRequests,
  renderPane,
  settle,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptReplies } from './keptReplies';
import { forgetKeptViews } from './keptViews';
import { openBoardComments, useCommentsRequestStore } from './openBoardComments';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * The comment drawer on an item with several threads, against the mock
 * backend: the list of the threads or one thread open, never both; moving
 * between them; starting another thread; the text typed in each kept apart;
 * and only the open thread marked read.
 */

const PATH = 'flow.board.json';
const BOARD_ID = 'b-1';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The thread requests the pane made, in order. */
const threadRequests = recordThreadRequests(server);

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpLayout();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  forgetBoardLayouts();
  forgetKeptViews();
  forgetKeptReplies();
});
afterAll(() => server.close());

beforeEach(() => {
  threadRequests.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetPersonRevisions();
  useCommentsRequestStore.setState({ request: null });
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

const AT = '2026-12-20T02:00:00Z';
const LATER = '2026-12-20T03:04:05Z';

/**
 * Two threads on Start — `t-entry`, with an agent's reply the person has not
 * read, and `t-split`, read through — one on Middle, and none on End.
 */
function threads(): MockCommentThread[] {
  return [
    {
      id: 't-entry',
      target: { kind: 'node', id: 'n0' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Why start\nhere?' },
        { author: 'agent', written_at: LATER, body: 'It is the entry point.' },
      ],
      personRead: 1,
    },
    {
      id: 't-split',
      target: { kind: 'node', id: 'n0' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Split this step?' },
        { author: 'agent', written_at: AT, body: 'Not yet.' },
        { author: 'person', written_at: AT, body: 'Fine.' },
        { author: 'agent', written_at: AT, body: 'Noted.' },
      ],
      personRead: 4,
    },
    {
      id: 't-middle',
      target: { kind: 'node', id: 'n1' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Rename this?' },
        { author: 'agent', written_at: AT, body: 'Done.' },
      ],
      personRead: 2,
    },
  ];
}

/** Show Start → Middle → End with {@link threads} and wait for it to be drawn. */
async function showBoard(): Promise<QueryClient> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, threads());
  const queryClient = renderPane();
  await screen.findByText('Start');
  await drawingReady();
  await waitFor(() => expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(2));
  return queryClient;
}

function drawer(): HTMLElement {
  return screen.getByTestId('board-comment-drawer');
}

/** Open the drawer on the node labelled `label` by clicking it. */
async function openOn(label: string): Promise<void> {
  click(flowNode(node(label)));
  await waitFor(() =>
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent(label),
  );
}

function rows(): HTMLElement[] {
  return within(drawer()).queryAllByTestId('board-comment-thread-row');
}

/** The row of the thread `id` in the drawer's list. */
function row(id: string): HTMLElement {
  const found = rows().find((element) => element.getAttribute('data-thread') === id);
  expect(found, id).toBeDefined();
  return found as HTMLElement;
}

function input(): HTMLTextAreaElement | null {
  return within(drawer()).queryByTestId('board-comment-input') as HTMLTextAreaElement | null;
}

/** The threads open in the drawer, by id. */
function openThreads(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-comment-thread')
    .map((element) => element.getAttribute('data-thread'));
}

/** The comments the drawer shows, as `author: body`, in order. */
function shownComments(): string[] {
  return within(drawer())
    .queryAllByTestId('board-comment')
    .map(
      (element) =>
        `${element.getAttribute('data-author')}: ${element.querySelector('[data-comment-body]')?.textContent}`,
    );
}

function button(name: string): HTMLElement {
  return within(drawer()).getByRole('button', { name });
}

describe('BoardPane comment threads', () => {
  it('shows first the input on an item with no thread, the thread on one with one, and the list on one with several', async () => {
    await showBoard();

    await openOn('End');
    expect(within(drawer()).getByText('No comments yet.')).toBeInTheDocument();
    expect(input()).toHaveAccessibleName('New comment');
    expect(rows()).toEqual([]);
    expect(within(drawer()).queryByRole('button', { name: 'New thread' })).toBeNull();

    await openOn('Middle');
    await waitFor(() => expect(shownComments()).toEqual(['person: Rename this?', 'agent: Done.']));
    expect(openThreads()).toEqual(['t-middle']);
    // The reply input is the thread's, under its comments.
    expect(input()).toHaveAccessibleName('Reply');
    expect(rows()).toEqual([]);
    // One thread, so no list to go back to.
    expect(within(drawer()).queryByRole('button', { name: /All threads/ })).toBeNull();
    expect(within(drawer()).queryByRole('button', { name: /Reply here/ })).toBeNull();

    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((element) => element.getAttribute('data-thread'))).toEqual([
      't-entry',
      't-split',
    ]);
    expect(input()).toBeNull();
    expect(openThreads()).toEqual([]);
    expect(shownComments()).toEqual([]);
  });

  it('lists each thread with the start of its first comment, its count, its last time and an unread mark, and opens it', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));

    const entry = row('t-entry');
    await waitFor(() =>
      expect(entry.querySelector('[data-thread-start]')).toHaveTextContent('Why start here?'),
    );
    expect(entry.querySelector('[data-thread-count]')).toHaveTextContent('2 comments');
    const last = entry.querySelector('time');
    expect(last).toHaveAttribute('dateTime', LATER);
    expect(last).toHaveTextContent(formatLocalDateTime(LATER, true)!);
    expect(
      within(entry).getByRole('img', { name: 'Unread reply from the agent' }),
    ).toBeInTheDocument();

    const split = row('t-split');
    await waitFor(() =>
      expect(split.querySelector('[data-thread-start]')).toHaveTextContent('Split this step?'),
    );
    expect(split.querySelector('[data-thread-count]')).toHaveTextContent('4 comments');
    expect(within(split).queryByRole('img')).toBeNull();

    await user.click(split);
    await waitFor(() => expect(openThreads()).toEqual(['t-split']));
    expect(shownComments()).toEqual([
      'person: Split this step?',
      'agent: Not yet.',
      'person: Fine.',
      'agent: Noted.',
    ]);
    expect(rows()).toEqual([]);
    expect(input()).toHaveFocus();

    // Back to the list.
    await user.click(button('All threads'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(openThreads()).toEqual([]);
    expect(input()).toBeNull();
    expect(rows()[0]).toHaveFocus();
  });

  it('starts another thread with New thread, from the list and from an open thread, and then shows it', async () => {
    await showBoard();
    const user = userEvent.setup();

    // From the list.
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(button('New thread'));
    expect(rows()).toEqual([]);
    expect(input()).toHaveAccessibleName('New comment');
    expect(input()).toHaveFocus();
    await user.keyboard('A third question{Control>}{Enter}{/Control}');
    await waitFor(() => expect(threadRequests).toHaveLength(1));
    expect(threadRequests[0]).toEqual({
      method: 'POST',
      route: 'threads',
      body: { target: { kind: 'node', id: 'n0' }, body: 'A third question' },
    });
    await waitFor(() => expect(shownComments()).toEqual(['person: A third question']));
    expect(openThreads()).toHaveLength(1);
    const started = openThreads()[0];
    expect(started).toMatch(/^t-mock/);
    expect(input()).toHaveAccessibleName('Reply');
    expect(input()).toHaveValue('');
    await user.click(button('All threads'));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().map((element) => element.getAttribute('data-thread'))).toContain(started);

    // From the one thread open on Middle.
    await openOn('Middle');
    await waitFor(() => expect(openThreads()).toEqual(['t-middle']));
    await user.click(button('New thread'));
    expect(openThreads()).toEqual([]);
    // Back to the one thread there is.
    await user.click(button('Back to the thread'));
    expect(openThreads()).toEqual(['t-middle']);
    await user.click(button('New thread'));
    await user.type(input()!, 'Another angle{Control>}{Enter}{/Control}');
    await waitFor(() => expect(threadRequests).toHaveLength(2));
    expect(threadRequests[1]).toMatchObject({
      route: 'threads',
      body: { target: { kind: 'node', id: 'n1' }, body: 'Another angle' },
    });
    await waitFor(() => expect(shownComments()).toEqual(['person: Another angle']));
    // Two threads now, so the list is there to go back to.
    await user.click(button('All threads'));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('keeps the text typed in each thread and in a new thread apart, and sends to the thread open', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));

    await user.click(row('t-entry'));
    await user.type(input()!, 'About the entry');
    await user.click(button('All threads'));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('');
    await user.type(input()!, 'About the split');
    await user.click(button('New thread'));
    expect(input()).toHaveValue('');
    await user.type(input()!, 'Something new');

    await user.click(button('All threads'));
    await user.click(row('t-entry'));
    expect(input()).toHaveValue('About the entry');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(threadRequests.filter((request) => request.route.endsWith('/comments'))).toEqual([
        {
          method: 'POST',
          route: 'threads/t-entry/comments',
          body: { body: 'About the entry' },
        },
      ]),
    );
    await waitFor(() => expect(input()).toHaveValue(''));

    await user.click(button('All threads'));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('About the split');
    await user.click(button('New thread'));
    expect(input()).toHaveValue('Something new');

    // On another item and back, each is still there.
    await openOn('Middle');
    expect(input()).toHaveValue('');
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('About the split');
  });

  it('shows the text typed in a thread when the item leaves the board while the list is shown', async () => {
    const queryClient = await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(row('t-entry'));
    await user.type(input()!, 'About the entry');
    await user.click(button('All threads'));
    expect(input()).toBeNull();

    // Start leaves the board, and its threads the listing.
    const full = board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']);
    const left = {
      ...full,
      nodes: full.nodes.filter((entry) => entry.id !== 'n0'),
      edges: full.edges.filter((edge) => edge.from !== 'n0'),
    };
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: left }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(left));
    await waitFor(() => expect(within(drawer()).getByTestId('board-comment-gone')).toBeVisible());
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Start');
    expect(input()).toHaveValue('About the entry');
    expect(input()).toHaveAccessibleName('Reply');
  });

  it('opens the thread of a comment linked from the conversation directly, on an item with several threads', async () => {
    await showBoard();
    act(() =>
      openBoardComments(
        SESSION_ID,
        PATH,
        { kind: 'node', id: 'n0' },
        { threadId: 't-split', index: 2 },
      ),
    );
    await waitFor(() => expect(openThreads()).toEqual(['t-split']));
    expect(rows()).toEqual([]);
    await waitFor(() =>
      expect(
        within(drawer())
          .getAllByTestId('board-comment')
          .map((comment) => comment.hasAttribute('data-revealed')),
      ).toEqual([false, false, true, false]),
    );
    expect(input()).toHaveAccessibleName('Reply');
    expect(button('All threads')).toBeInTheDocument();
  });

  it('marks only the thread opened read, and nothing for the list', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await waitFor(() =>
      expect(row('t-entry').querySelector('[data-thread-start]')).toHaveTextContent(
        'Why start here?',
      ),
    );
    await settle();
    expect(threadRequests).toEqual([]);

    await user.click(row('t-split'));
    await within(drawer()).findByText('Noted.');
    await settle();
    expect(threadRequests).toEqual([]);

    await user.click(button('All threads'));
    await user.click(row('t-entry'));
    await within(drawer()).findByText('It is the entry point.');
    await waitFor(() =>
      expect(threadRequests).toEqual([
        { method: 'POST', route: 'threads/t-entry/read', body: null },
      ]),
    );
    await user.click(button('All threads'));
    await waitFor(() =>
      expect(
        within(row('t-entry')).queryByRole('img', {
          name: 'Unread reply from the agent',
        }),
      ).toBeNull(),
    );
    await settle();
    expect(threadRequests).toHaveLength(1);
  });
});
