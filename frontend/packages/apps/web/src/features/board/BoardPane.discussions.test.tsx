import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';
import { getResponse, http, HttpResponse, type RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import {
  SESSION_ID,
  createMockApi,
  mockBoardRevision,
  type MockDiscussion,
} from '@delta/api-mocks';
import { applySessionEvent } from '../../data/applySessionEvent';
import { useNavStore } from '../../store/navStore';
import { formatLocalDateTime } from '../../utils/formatLocalDateTime';
import {
  board,
  click,
  deliverBoardChanged,
  drawingReady,
  flowNode,
  node,
  recordDiscussionRequests,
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
 * The comment drawer on an item with several discussions, against the mock
 * backend: the list of the discussions or one discussion open, never both;
 * moving between them; starting another discussion; the text typed in each kept
 * apart; and only the open discussion marked read.
 */

const PATH = 'flow.board.json';
const BOARD_ID = 'b-1';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The discussion requests the pane made, in order. */
const discussionRequests = recordDiscussionRequests(server);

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
  discussionRequests.length = 0;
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
 * Two discussions on Start — `t-entry`, with an agent's reply the person has
 * not read, and `t-split`, read through — one on Middle, and none on End.
 */
function discussions(): MockDiscussion[] {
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

/** Show Start → Middle → End with {@link discussions} and wait for it to be drawn. */
async function showBoard(): Promise<QueryClient> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, discussions());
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
  return within(drawer()).queryAllByTestId('board-discussion-row');
}

/** The row of the discussion `id` in the drawer's list. */
function row(id: string): HTMLElement {
  const found = rows().find((element) => element.getAttribute('data-discussion') === id);
  expect(found, id).toBeDefined();
  return found as HTMLElement;
}

function input(): HTMLTextAreaElement | null {
  return within(drawer()).queryByTestId('board-comment-input') as HTMLTextAreaElement | null;
}

/** The discussions open in the drawer, by id. */
function openDiscussions(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-discussion')
    .map((element) => element.getAttribute('data-discussion'));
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

describe('BoardPane discussions', () => {
  it('shows first the input on an item with no discussion, the discussion on one with one, and the list on one with several', async () => {
    await showBoard();

    await openOn('End');
    expect(within(drawer()).getByText('No comments yet.')).toBeInTheDocument();
    expect(input()).toHaveAccessibleName('New comment');
    expect(rows()).toEqual([]);
    expect(within(drawer()).queryByRole('button', { name: 'New discussion' })).toBeNull();

    await openOn('Middle');
    await waitFor(() => expect(shownComments()).toEqual(['person: Rename this?', 'agent: Done.']));
    expect(openDiscussions()).toEqual(['t-middle']);
    // The reply input is the discussion's, under its comments.
    expect(input()).toHaveAccessibleName('Reply');
    expect(rows()).toEqual([]);
    // One discussion, so no list to go back to.
    expect(within(drawer()).queryByRole('button', { name: /All discussions/ })).toBeNull();
    expect(within(drawer()).queryByRole('button', { name: /Reply here/ })).toBeNull();

    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((element) => element.getAttribute('data-discussion'))).toEqual([
      't-entry',
      't-split',
    ]);
    expect(input()).toBeNull();
    expect(openDiscussions()).toEqual([]);
    expect(shownComments()).toEqual([]);
  });

  it('lists each discussion with the start of its first comment, its count, its last time and an unread mark, and opens it', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));

    const entry = row('t-entry');
    await waitFor(() =>
      expect(entry.querySelector('[data-discussion-start]')).toHaveTextContent('Why start here?'),
    );
    expect(entry.querySelector('[data-discussion-count]')).toHaveTextContent('2 comments');
    const last = entry.querySelector('time');
    expect(last).toHaveAttribute('dateTime', LATER);
    expect(last).toHaveTextContent(formatLocalDateTime(LATER, true)!);
    expect(
      within(entry).getByRole('img', { name: 'Unread reply from the agent' }),
    ).toBeInTheDocument();

    const split = row('t-split');
    await waitFor(() =>
      expect(split.querySelector('[data-discussion-start]')).toHaveTextContent('Split this step?'),
    );
    expect(split.querySelector('[data-discussion-count]')).toHaveTextContent('4 comments');
    expect(within(split).queryByRole('img')).toBeNull();

    await user.click(split);
    await waitFor(() => expect(openDiscussions()).toEqual(['t-split']));
    expect(shownComments()).toEqual([
      'person: Split this step?',
      'agent: Not yet.',
      'person: Fine.',
      'agent: Noted.',
    ]);
    expect(rows()).toEqual([]);
    expect(input()).toHaveFocus();

    // Back to the list.
    await user.click(button('All discussions'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(openDiscussions()).toEqual([]);
    expect(input()).toBeNull();
    expect(rows()[0]).toHaveFocus();
  });

  it('starts another discussion with New discussion, from the list and from an open discussion, and then shows it', async () => {
    await showBoard();
    const user = userEvent.setup();

    // From the list.
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(button('New discussion'));
    expect(rows()).toEqual([]);
    expect(input()).toHaveAccessibleName('New comment');
    expect(input()).toHaveFocus();
    await user.keyboard('A third question{Control>}{Enter}{/Control}');
    await waitFor(() => expect(discussionRequests).toHaveLength(1));
    expect(discussionRequests[0]).toEqual({
      method: 'POST',
      route: 'discussions',
      body: { target: { kind: 'node', id: 'n0' }, body: 'A third question' },
    });
    await waitFor(() => expect(shownComments()).toEqual(['person: A third question']));
    expect(openDiscussions()).toHaveLength(1);
    const started = openDiscussions()[0];
    expect(started).toMatch(/^t-mock/);
    expect(input()).toHaveAccessibleName('Reply');
    expect(input()).toHaveValue('');
    await user.click(button('All discussions'));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().map((element) => element.getAttribute('data-discussion'))).toContain(started);

    // From the one discussion open on Middle.
    await openOn('Middle');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-middle']));
    await user.click(button('New discussion'));
    expect(openDiscussions()).toEqual([]);
    // Back to the one discussion there is.
    await user.click(button('Back to the discussion'));
    expect(openDiscussions()).toEqual(['t-middle']);
    await user.click(button('New discussion'));
    await user.type(input()!, 'Another angle{Control>}{Enter}{/Control}');
    await waitFor(() => expect(discussionRequests).toHaveLength(2));
    expect(discussionRequests[1]).toMatchObject({
      route: 'discussions',
      body: { target: { kind: 'node', id: 'n1' }, body: 'Another angle' },
    });
    await waitFor(() => expect(shownComments()).toEqual(['person: Another angle']));
    // Two discussions now, so the list is there to go back to.
    await user.click(button('All discussions'));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('keeps the text typed in each discussion and in a new discussion apart, and sends to the discussion open', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));

    await user.click(row('t-entry'));
    await user.type(input()!, 'About the entry');
    await user.click(button('All discussions'));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('');
    await user.type(input()!, 'About the split');
    await user.click(button('New discussion'));
    expect(input()).toHaveValue('');
    await user.type(input()!, 'Something new');

    await user.click(button('All discussions'));
    await user.click(row('t-entry'));
    expect(input()).toHaveValue('About the entry');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(discussionRequests.filter((request) => request.route.endsWith('/comments'))).toEqual([
        {
          method: 'POST',
          route: 'discussions/t-entry/comments',
          body: { body: 'About the entry' },
        },
      ]),
    );
    await waitFor(() => expect(input()).toHaveValue(''));

    await user.click(button('All discussions'));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('About the split');
    await user.click(button('New discussion'));
    expect(input()).toHaveValue('Something new');

    // On another item and back, each is still there.
    await openOn('Middle');
    expect(input()).toHaveValue('');
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(row('t-split'));
    expect(input()).toHaveValue('About the split');
  });

  it('shows the text typed in a discussion when the item leaves the board while the list is shown', async () => {
    const queryClient = await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(row('t-entry'));
    await user.type(input()!, 'About the entry');
    await user.click(button('All discussions'));
    expect(input()).toBeNull();

    // Start leaves the board, and its discussions the listing.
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
    // The discussion, read again, is not found: the drawer says why, not the
    // server's error.
    expect(await within(drawer()).findByTestId('board-discussion-gone')).toHaveTextContent(
      'This node is no longer on the board, so its comments cannot be shown.',
    );
    expect(within(drawer()).queryByText(/no discussion/)).toBeNull();
    expect(input()).toHaveValue('About the entry');
  });

  it('says the item is gone when its open discussion, with no draft, is read again after the item left, before the pane hears of it', async () => {
    const queryClient = await showBoard();
    await openOn('Middle');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-middle']));
    await within(drawer()).findByText('Done.');

    // Middle left the board on the server; the pane hears of a comment first,
    // and the discussion is read again before the list is.
    let listed: () => void = () => {};
    server.use(
      http.get('*/api/sessions/:id/board/discussions', async ({ request }) => {
        const response = await getResponse(mockApi.handlers as RequestHandler[], request);
        await new Promise<void>((resolve) => {
          listed = resolve;
        });
        return response;
      }),
    );
    const full = board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']);
    mockApi.setBoardFiles(SESSION_ID, [
      {
        path: PATH,
        board: {
          ...full,
          nodes: full.nodes.filter((entry) => entry.id !== 'n1'),
          edges: full.edges.filter((edge) => edge.from !== 'n1' && edge.to !== 'n1'),
        },
      },
    ]);
    act(() =>
      applySessionEvent(
        {
          kind: 'board_comments_changed',
          session_id: SESSION_ID,
          path: PATH,
          discussion_id: 't-split',
        },
        queryClient,
        null,
        SESSION_ID,
      ),
    );
    expect(await within(drawer()).findByTestId('board-discussion-gone')).toHaveTextContent(
      'This node is no longer on the board, so its comments cannot be shown.',
    );
    expect(within(drawer()).queryByText(/no discussion/)).toBeNull();
    expect(input()).toHaveValue('');
    act(() => listed());
  });

  it('shows any other error reading a discussion as the server gives it', async () => {
    await showBoard();
    server.use(
      http.get('*/api/sessions/:id/board/discussions/:discussionId', () =>
        HttpResponse.json({ error: 'the store is unreadable' }, { status: 500 }),
      ),
    );
    await openOn('Middle');
    expect(await within(drawer()).findByText('the store is unreadable')).toBeVisible();
    expect(within(drawer()).queryByTestId('board-discussion-gone')).toBeNull();
  });

  it('opens the discussion of a comment linked from the conversation directly, on an item with several discussions', async () => {
    await showBoard();
    act(() =>
      openBoardComments(
        SESSION_ID,
        PATH,
        { kind: 'node', id: 'n0' },
        { discussionId: 't-split', index: 2 },
      ),
    );
    await waitFor(() => expect(openDiscussions()).toEqual(['t-split']));
    expect(rows()).toEqual([]);
    await waitFor(() =>
      expect(
        within(drawer())
          .getAllByTestId('board-comment')
          .map((comment) => comment.hasAttribute('data-revealed')),
      ).toEqual([false, false, true, false]),
    );
    expect(input()).toHaveAccessibleName('Reply');
    expect(button('All discussions')).toBeInTheDocument();
  });

  it('marks only the discussion opened read, and nothing for the list', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await waitFor(() =>
      expect(row('t-entry').querySelector('[data-discussion-start]')).toHaveTextContent(
        'Why start here?',
      ),
    );
    await settle();
    expect(discussionRequests).toEqual([]);

    await user.click(row('t-split'));
    await within(drawer()).findByText('Noted.');
    await settle();
    expect(discussionRequests).toEqual([]);

    await user.click(button('All discussions'));
    await user.click(row('t-entry'));
    await within(drawer()).findByText('It is the entry point.');
    await waitFor(() =>
      expect(discussionRequests).toEqual([
        { method: 'POST', route: 'discussions/t-entry/read', body: null },
      ]),
    );
    await user.click(button('All discussions'));
    await waitFor(() =>
      expect(
        within(row('t-entry')).queryByRole('img', {
          name: 'Unread reply from the agent',
        }),
      ).toBeNull(),
    );
    await settle();
    expect(discussionRequests).toHaveLength(1);
  });
});
