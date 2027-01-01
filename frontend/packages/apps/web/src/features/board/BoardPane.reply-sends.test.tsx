import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';
import { getResponse, http, HttpResponse, type RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockDiscussion } from '@delta/api-mocks';
import { applySessionEvent } from '../../data/applySessionEvent';
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  drawingReady,
  flowNode,
  node,
  recordDiscussionRequests,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptReplies } from './keptReplies';
import { forgetKeptViews } from './keptViews';
import { useCommentsRequestStore } from './openBoardComments';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Sends from the comment drawer whose answers are held back, against the mock
 * backend: each discussion's input waits for its own send alone, answers that
 * come in either order act on their own discussion, and a new discussion left
 * before its answer comes stays left.
 */

const PATH = 'flow.board.json';
const BOARD_ID = 'b-1';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The discussion requests the pane made, in order. */
const discussionRequests = recordDiscussionRequests(server);

/** The answers held back, by discussion id (`new` for a discussion started). */
const held = new Map<string, () => void>();
let stopEvents: () => void = () => {};

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpLayout();
});
afterEach(() => {
  stopEvents();
  for (const release of held.values()) {
    release();
  }
  held.clear();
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

/** Two discussions on Start, `t-entry` and `t-split`, and none on End. */
function discussions(): MockDiscussion[] {
  return [
    {
      id: 't-entry',
      target: { kind: 'node', id: 'n0' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Why start here?' },
        { author: 'agent', written_at: AT, body: 'It is the entry point.' },
      ],
      personRead: 2,
    },
    {
      id: 't-split',
      target: { kind: 'node', id: 'n0' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Split this step?' },
        { author: 'agent', written_at: AT, body: 'Not yet.' },
      ],
      personRead: 2,
    },
  ];
}

/**
 * Show Start → Middle → End with {@link discussions}, the mock's
 * `board_comments_changed` events delivered to the page as the server sends
 * them (before the answer to the request that made them).
 */
async function showBoard(): Promise<QueryClient> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, discussions());
  const queryClient = renderPane();
  stopEvents = mockApi.onServerEvent((event) =>
    act(() => applySessionEvent(event, queryClient, null, SESSION_ID)),
  );
  await screen.findByText('Start');
  await drawingReady();
  await waitFor(() => expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(1));
  return queryClient;
}

/**
 * Hold back the answers to comments sent: the mock backend takes each at once
 * (and announces it), but its answer comes only once {@link release}d. A
 * discussion in `refuse` is answered `422 comment_refused` instead, taking
 * nothing.
 */
function holdAnswers(refuse: readonly string[] = []): void {
  const answer = async ({
    request,
    params,
  }: {
    request: Request;
    params: Record<string, string | readonly string[] | undefined>;
  }) => {
    const key = params.discussionId === undefined ? 'new' : String(params.discussionId);
    const response = refuse.includes(key)
      ? HttpResponse.json(
          { error: 'the store is busy', code: 'comment_refused', kind: 'busy' },
          { status: 422 },
        )
      : await getResponse(mockApi.handlers as RequestHandler[], request);
    await new Promise<void>((resolve) => held.set(key, resolve));
    return response;
  };
  server.use(
    http.post('*/api/sessions/:id/board/discussions', answer),
    http.post('*/api/sessions/:id/board/discussions/:discussionId/comments', answer),
  );
}

/** Let the answer held back for `key` come, once its request has been made. */
async function release(key: string): Promise<void> {
  await waitFor(() => expect(held.has(key)).toBe(true));
  const answer = held.get(key) as () => void;
  held.delete(key);
  await act(async () => {
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function drawer(): HTMLElement {
  return screen.getByTestId('board-comment-drawer');
}

async function openOn(label: string): Promise<void> {
  click(flowNode(node(label)));
  await waitFor(() =>
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent(label),
  );
}

function row(id: string): HTMLElement {
  const found = within(drawer())
    .queryAllByTestId('board-discussion-row')
    .find((element) => element.getAttribute('data-discussion') === id);
  expect(found, id).toBeDefined();
  return found as HTMLElement;
}

function input(): HTMLTextAreaElement {
  return within(drawer()).getByTestId('board-comment-input') as HTMLTextAreaElement;
}

function openDiscussions(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-discussion')
    .map((element) => element.getAttribute('data-discussion'));
}

function button(name: string): HTMLElement {
  return within(drawer()).getByRole('button', { name });
}

function outcome(): HTMLElement | null {
  return within(drawer()).queryByTestId('board-comment-outcome');
}

/** Open the discussion `id` on Start, from its list. */
async function openDiscussion(user: ReturnType<typeof userEvent.setup>, id: string) {
  if (within(drawer()).queryAllByTestId('board-discussion-row').length === 0) {
    await user.click(button('All discussions'));
  }
  await user.click(row(id));
  await waitFor(() => expect(openDiscussions()).toEqual([id]));
}

/** Type `text` into the input and send it with Ctrl+Enter. */
async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(input(), `${text}{Control>}{Enter}{/Control}`);
}

const replies = () => discussionRequests.filter((request) => request.route.endsWith('/comments'));

describe('BoardPane reply sends held in flight', () => {
  it('keeps the input of a discussion waiting for its send while the person stays, and clears it on the answer', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();
    await openOn('Start');
    await openDiscussion(user, 't-entry');

    await send(user, 'About the entry');
    await waitFor(() => expect(replies()).toHaveLength(1));
    expect(input()).toHaveValue('About the entry');
    expect(input()).toHaveAttribute('readonly');
    expect(button('Post reply')).toBeDisabled();

    await release('t-entry');
    await waitFor(() => expect(input()).toHaveValue(''));
    expect(input()).not.toHaveAttribute('readonly');
  });

  it('leaves another discussion writable while a reply is sent, and the answers in order act on their own discussion', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();
    await openOn('Start');
    await openDiscussion(user, 't-entry');
    await send(user, 'About the entry');
    await waitFor(() => expect(replies()).toHaveLength(1));

    await openDiscussion(user, 't-split');
    expect(input()).toHaveValue('');
    expect(input()).not.toHaveAttribute('readonly');
    await send(user, 'About the split');
    await waitFor(() => expect(replies()).toHaveLength(2));
    expect(replies().map((request) => request.route)).toEqual([
      'discussions/t-entry/comments',
      'discussions/t-split/comments',
    ]);
    expect(input()).toHaveAttribute('readonly');

    // Back in the first while its send is in flight: it shows what was sent.
    await openDiscussion(user, 't-entry');
    expect(input()).toHaveValue('About the entry');
    expect(input()).toHaveAttribute('readonly');

    await release('t-entry');
    await waitFor(() => expect(input()).not.toHaveAttribute('readonly'));
    expect(input()).toHaveValue('');
    await user.type(input(), 'A draft');
    await release('t-split');
    expect(input()).toHaveValue('A draft');
    await openDiscussion(user, 't-split');
    expect(input()).toHaveValue('');
    expect(input()).not.toHaveAttribute('readonly');
    expect(outcome()).toBeNull();
  });

  it('keeps a draft typed in another discussion when answers come out of order', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();
    await openOn('Start');
    await openDiscussion(user, 't-entry');
    await send(user, 'About the entry');
    await openDiscussion(user, 't-split');
    await send(user, 'About the split');
    await waitFor(() => expect(replies()).toHaveLength(2));
    await user.click(button('New discussion'));
    await user.type(input(), 'Something new');

    // The later send is answered first.
    await release('t-split');
    await release('t-entry');
    expect(input()).toHaveAccessibleName('New comment');
    expect(input()).toHaveValue('Something new');
    expect(openDiscussions()).toEqual([]);

    await openDiscussion(user, 't-entry');
    expect(input()).toHaveValue('');
    expect(outcome()).toBeNull();
    await openDiscussion(user, 't-split');
    expect(input()).toHaveValue('');
    expect(outcome()).toBeNull();
  });

  it('puts a refused reply back in its own discussion when the person is elsewhere, and says why there alone', async () => {
    await showBoard();
    holdAnswers(['t-entry']);
    const user = userEvent.setup();
    await openOn('Start');
    await openDiscussion(user, 't-entry');
    await send(user, 'About the entry');
    await waitFor(() => expect(replies()).toHaveLength(1));

    await openDiscussion(user, 't-split');
    await user.type(input(), 'A draft');
    await release('t-entry');
    expect(input()).toHaveValue('A draft');
    expect(outcome()).toBeNull();

    await openDiscussion(user, 't-entry');
    expect(input()).toHaveValue('About the entry');
    expect(input()).not.toHaveAttribute('readonly');
    expect(outcome()).toHaveTextContent('the store is busy');
  });

  it('stays on New discussion pressed after the first comment was sent and before its answer, keeping what is typed there', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();
    await openOn('End');
    expect(input()).toHaveAccessibleName('New comment');
    await send(user, 'Is this the end?');

    // The server announces the discussion before it answers: the list names
    // it, and the drawer shows it.
    await waitFor(() => expect(openDiscussions()).toHaveLength(1));
    const started = openDiscussions()[0];
    expect(started).toMatch(/^t-mock/);
    await user.click(button('New discussion'));
    expect(openDiscussions()).toEqual([]);
    expect(input()).toHaveAccessibleName('New comment');
    expect(input()).not.toHaveAttribute('readonly');
    await user.type(input(), 'A second thought');

    await release('new');
    expect(openDiscussions()).toEqual([]);
    expect(input()).toHaveAccessibleName('New comment');
    expect(input()).toHaveValue('A second thought');
  });

  it('shows the discussion started when the person stays, whether the answer or the list names it first', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();

    // The list names it first, and the drawer is already on it.
    await openOn('End');
    await send(user, 'Is this the end?');
    await waitFor(() => expect(openDiscussions()).toHaveLength(1));
    const started = openDiscussions()[0];
    await release('new');
    expect(openDiscussions()).toEqual([started]);
    expect(input()).toHaveAccessibleName('Reply');
    expect(input()).toHaveValue('');

    // On an item whose list does not change before the answer (the event is
    // not delivered), the answer opens it.
    stopEvents();
    await openOn('Middle');
    await send(user, 'Rename this?');
    await waitFor(() => expect(held.has('new')).toBe(true));
    expect(input()).toHaveAttribute('readonly');
    await release('new');
    await waitFor(() => expect(openDiscussions()).toHaveLength(1));
    expect(input()).toHaveAccessibleName('Reply');
    expect(input()).toHaveValue('');
  });

  it('stays on the discussion moved to while a new discussion is started, and leaves its draft', async () => {
    await showBoard();
    holdAnswers();
    const user = userEvent.setup();
    await openOn('Start');
    await user.click(button('New discussion'));
    stopEvents();
    await send(user, 'A third question');
    await waitFor(() => expect(held.has('new')).toBe(true));

    await openDiscussion(user, 't-entry');
    expect(input()).not.toHaveAttribute('readonly');
    await user.type(input(), 'A draft');
    await release('new');
    expect(openDiscussions()).toEqual(['t-entry']);
    expect(input()).toHaveValue('A draft');
  });
});
