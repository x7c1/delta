import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';
import { getResponse, http, HttpResponse, type RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockDiscussion } from '@delta/api-mocks';
import type { SessionDiscussion } from '@delta/wire-gen';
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
  warmUpPane,
} from './BoardPane.testkit';
import { forgetKeptReplies } from './keptReplies';
import { forgetKeptViews } from './keptViews';
import { useCommentsRequestStore } from './openBoardComments';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * What the comment drawer's input keeps and says after a send that went
 * wrong, against the mock backend: every refused text stays in the input, and
 * the warning that the agent was not notified lasts until the drawer closes
 * or the agent replies, while a refusal outlasts both.
 */

const PATH = 'flow.board.json';
const BOARD_ID = 'b-1';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The discussion requests the pane made, in order. */
const discussionRequests = recordDiscussionRequests(server);

/** The answers held back, in the order their requests came. */
const held: (() => void)[] = [];
let stopEvents: () => void = () => {};

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpPane(mockApi);
});
afterEach(() => {
  stopEvents();
  for (const release of held.splice(0)) {
    release();
  }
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

/** One discussion on Start, `t-entry`, and none on End. */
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
  ];
}

/**
 * Show Start → Middle → End with {@link discussions}, the mock's
 * `board_comments_changed` events delivered to the page as the server sends
 * them.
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

/** Refuse every comment sent with `422 comment_refused`, once {@link release}d. */
function refuseHeld(): void {
  const refuse = async () => {
    await new Promise<void>((resolve) => held.push(resolve));
    return HttpResponse.json(
      { error: 'the store is busy', code: 'comment_refused', kind: 'busy' },
      { status: 422 },
    );
  };
  server.use(
    http.post('*/api/sessions/:id/board/discussions', refuse),
    http.post('*/api/sessions/:id/board/discussions/:discussionId/comments', refuse),
  );
}

/** Let the oldest answer held back come, once its request has been made. */
async function release(): Promise<void> {
  await waitFor(() => expect(held.length).toBeGreaterThan(0));
  const answer = held.shift() as () => void;
  await act(async () => {
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Keep each reply as the mock does, but answer that the agent was not notified. */
function answerNotNotified(): void {
  server.use(
    http.post(
      '*/api/sessions/:id/board/discussions/:discussionId/comments',
      async ({ request }) => {
        const kept = await getResponse(mockApi.handlers as RequestHandler[], request);
        const body = (await (kept as Response).json()) as SessionDiscussion;
        return HttpResponse.json({
          ...body,
          agent_notice: { status: 'not_sent', reason: 'session cannot be resumed' },
        });
      },
    ),
  );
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

function input(): HTMLTextAreaElement {
  return within(drawer()).getByTestId('board-comment-input') as HTMLTextAreaElement;
}

function outcome(): HTMLElement | null {
  return within(drawer()).queryByTestId('board-comment-outcome');
}

function openDiscussions(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-discussion')
    .map((element) => element.getAttribute('data-discussion'));
}

/** Put `text` in the input and send it with Ctrl+Enter. */
async function send(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
  await user.click(input());
  await user.paste(text);
  await user.keyboard('{Control>}{Enter}{/Control}');
}

/** Close the drawer with its button, and wait for it to go. */
async function closeDrawer(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
  await waitFor(() => expect(screen.queryByTestId('board-comment-drawer')).toBeNull());
}

/** Leave End for Start and come back, so that End's input starts afresh. */
async function leaveEndAndReturn(): Promise<void> {
  await openOn('Start');
  await openOn('End');
  expect(input()).toHaveAccessibleName('New comment');
  expect(input()).not.toHaveAttribute('readonly');
}

describe('BoardPane refused comments', () => {
  it('fills an empty input with the refused text', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('End');
    await send(user, 'Is this the end?');
    await waitFor(() => expect(held).toHaveLength(1));

    await release();
    await waitFor(() => expect(input()).toHaveValue('Is this the end?'));
    expect(outcome()).toHaveTextContent('the store is busy');
  });

  it('keeps what was typed since and puts the refused text after it, a blank line between', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('End');
    await send(user, 'Is this the end?');
    await waitFor(() => expect(held).toHaveLength(1));

    await leaveEndAndReturn();
    await user.click(input());
    await user.paste('A second thought');
    await release();
    await waitFor(() => expect(input()).toHaveValue('A second thought\n\nIs this the end?'));
    expect(outcome()).toHaveTextContent('the store is busy');
  });

  it('keeps the caret where it is in the text typed when a refused text comes back into the input', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('End');
    await send(user, 'Is this the end?');
    await waitFor(() => expect(held).toHaveLength(1));

    await leaveEndAndReturn();
    await user.click(input());
    await user.paste('A second thought');
    // The caret after "A second", in the middle of the text typed.
    input().setSelectionRange(8, 8);
    expect(input()).toHaveFocus();
    await release();
    await waitFor(() => expect(input()).toHaveValue('A second thought\n\nIs this the end?'));
    expect(input().selectionStart).toBe(8);
    expect(input().selectionEnd).toBe(8);

    await user.keyboard('!');
    expect(input()).toHaveValue('A second! thought\n\nIs this the end?');
  });

  it('keeps the caret after the text typed when the refused text comes back after trailing whitespace', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('End');
    await send(user, 'Is this the end?');
    await waitFor(() => expect(held).toHaveLength(1));

    await leaveEndAndReturn();
    await user.click(input());
    // The caret at the end, after a space that the restored text trims.
    await user.paste('A second thought ');
    expect(input()).toHaveFocus();
    await release();
    await waitFor(() => expect(input()).toHaveValue('A second thought\n\nIs this the end?'));
    expect(input().selectionStart).toBe(16);
    expect(input().selectionEnd).toBe(16);

    await user.keyboard('!');
    expect(input()).toHaveValue('A second thought!\n\nIs this the end?');
  });

  it('keeps every text of sends refused in a row', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('End');
    await send(user, 'First');
    await waitFor(() => expect(held).toHaveLength(1));
    await leaveEndAndReturn();
    await send(user, 'Second');
    await waitFor(() => expect(held).toHaveLength(2));
    await leaveEndAndReturn();
    await send(user, 'Third');
    await waitFor(() => expect(held).toHaveLength(3));
    await leaveEndAndReturn();

    await release();
    await waitFor(() => expect(input()).toHaveValue('First'));
    await release();
    await waitFor(() => expect(input()).toHaveValue('First\n\nSecond'));
    await release();
    await waitFor(() => expect(input()).toHaveValue('First\n\nSecond\n\nThird'));
  });

  it('still says why a reply was refused once the drawer is closed and opened again', async () => {
    await showBoard();
    refuseHeld();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-entry']));
    await send(user, 'Anyone?');
    await release();
    await waitFor(() => expect(outcome()).toHaveTextContent('the store is busy'));

    await closeDrawer(user);
    await openOn('Start');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-entry']));
    expect(outcome()).toHaveTextContent('the store is busy');
    expect(outcome()).toHaveAttribute('data-outcome', 'refused');
    expect(input()).toHaveValue('Anyone?');
  });
});

describe('BoardPane not-notified warning', () => {
  /** Reply in `t-entry` on Start, and wait for the warning that the agent was not notified. */
  async function replyNotNotified(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    answerNotNotified();
    await openOn('Start');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-entry']));
    await send(user, 'Anyone?');
    await waitFor(() =>
      expect(outcome()).toHaveTextContent('The agent was not notified: session cannot be resumed'),
    );
    expect(outcome()).toHaveAttribute('data-outcome', 'not-notified');
  }

  it('is gone once the drawer is closed and opened again', async () => {
    await showBoard();
    const user = userEvent.setup();
    await replyNotNotified(user);

    await closeDrawer(user);
    await openOn('Start');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-entry']));
    expect(outcome()).toBeNull();
  });

  it('is gone once the agent replies in the discussion', async () => {
    const queryClient = await showBoard();
    const user = userEvent.setup();
    await replyNotNotified(user);

    // The list read in again, with no reply from the agent: it stays.
    await act(() => queryClient.invalidateQueries());
    expect(outcome()).toHaveAttribute('data-outcome', 'not-notified');

    const next = discussions();
    next[0].comments.push(
      { author: 'person', written_at: AT, body: 'Anyone?' },
      { author: 'agent', written_at: AT, body: 'Here now.' },
    );
    mockApi.setBoardComments(BOARD_ID, next);
    act(() =>
      applySessionEvent(
        {
          kind: 'board_comments_changed',
          session_id: SESSION_ID,
          path: PATH,
          discussion_id: 't-entry',
        },
        queryClient,
        null,
        SESSION_ID,
      ),
    );
    await within(drawer()).findByText('Here now.');
    await waitFor(() => expect(outcome()).toBeNull());
  });
});
