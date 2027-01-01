import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockDiscussion } from '@delta/api-mocks';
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
 * Resolving and reopening discussions in the comment drawer, against the
 * mock backend: a resolved discussion leaves the list, the badge and the rule
 * that opens the only discussion; "Show N resolved" reaches it; and open, it
 * offers "Reopen" in place of its reply input.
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
  await warmUpPane(mockApi);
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

function discussion(
  id: string,
  node: string,
  bodies: string[],
  { resolved = false }: { resolved?: boolean } = {},
): MockDiscussion {
  const comments = bodies.map((body, index) => ({
    author: index % 2 === 0 ? ('person' as const) : ('agent' as const),
    written_at: AT,
    body,
  }));
  return {
    id,
    target: { kind: 'node', id: node },
    started_at: AT,
    comments,
    personRead: comments.length,
    resolved,
  };
}

/**
 * On Start, two discussions and a resolved one; on Middle, one discussion and a
 * resolved one whose last comment is the person's (so it would await the
 * agent's reply were it not resolved); on End, one discussion.
 */
function discussions(): MockDiscussion[] {
  return [
    discussion('t-entry', 'n0', ['Why start here?', 'It is the entry point.']),
    discussion('t-split', 'n0', ['Split this step?', 'Not yet.']),
    discussion('t-old', 'n0', ['Is this still needed?', 'No.', 'Then drop it.'], {
      resolved: true,
    }),
    discussion('t-middle', 'n1', ['Rename this?', 'Done.']),
    discussion('t-middle-old', 'n1', ['Was it renamed?'], { resolved: true }),
    discussion('t-end', 'n2', ['Is this the end?', 'Yes.']),
  ];
}

async function showBoard(): Promise<void> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, discussions());
  renderPane();
  await screen.findByText('Start');
  await drawingReady();
  await waitFor(() => expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(3));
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

/** The comment badge on the node labelled `label`, if it has one. */
function badge(label: string): HTMLElement | null {
  return within(node(label)).queryByTestId('board-comment-badge');
}

/** The ids of the rows in the drawer's list, resolved ones included when shown. */
function rowIds(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-discussion-row')
    .map((element) => element.getAttribute('data-discussion'));
}

function row(id: string): HTMLElement {
  const found = within(drawer())
    .queryAllByTestId('board-discussion-row')
    .find((element) => element.getAttribute('data-discussion') === id);
  expect(found, id).toBeDefined();
  return found as HTMLElement;
}

function input(): HTMLElement | null {
  return within(drawer()).queryByTestId('board-comment-input');
}

function openDiscussions(): (string | null)[] {
  return within(drawer())
    .queryAllByTestId('board-discussion')
    .map((element) => element.getAttribute('data-discussion'));
}

function button(name: string): HTMLElement {
  return within(drawer()).getByRole('button', { name });
}

function noButton(name: string): HTMLElement | null {
  return within(drawer()).queryByRole('button', { name });
}

describe('BoardPane resolved discussions', () => {
  it('resolving the only discussion on an item takes its badge away and shows the input with Show 1 resolved, and reopening it brings the badge back', async () => {
    await showBoard();
    const user = userEvent.setup();
    expect(badge('End')).toHaveAccessibleName('2 comments');

    await openOn('End');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-end']));
    await user.click(button('Resolve'));
    await waitFor(() => expect(input()).toHaveAccessibleName('New comment'));
    expect(discussionRequests).toEqual([
      { method: 'POST', route: 'discussions/t-end/resolve', body: null },
    ]);
    expect(openDiscussions()).toEqual([]);
    expect(within(drawer()).getByText('Every discussion here is resolved.')).toBeInTheDocument();
    expect(button('Show 1 resolved')).toBeInTheDocument();
    // Only the empty badge of the item the drawer is open on is left.
    await waitFor(() => expect(badge('End')).toHaveAccessibleName('No comments yet'));

    await user.click(button('Show 1 resolved'));
    await waitFor(() => expect(rowIds()).toEqual(['t-end']));
    expect(input()).toBeNull();
    await user.click(row('t-end'));
    await waitFor(() => expect(openDiscussions()).toEqual(['t-end']));
    await user.click(button('Reopen'));
    await waitFor(() => expect(input()).toHaveAccessibleName('Reply'));
    expect(discussionRequests.at(-1)).toEqual({
      method: 'POST',
      route: 'discussions/t-end/reopen',
      body: null,
    });
    expect(openDiscussions()).toEqual(['t-end']);
    await waitFor(() => expect(badge('End')).toHaveAccessibleName('2 comments'));
    expect(button('Resolve')).toBeInTheDocument();
  });

  it('leaves resolved discussions out of the list, of the rule that opens the only discussion and of the awaiting reply, and lists them with Show N resolved', async () => {
    await showBoard();
    const user = userEvent.setup();

    // Middle's resolved discussion awaits nothing and counts toward no badge.
    expect(badge('Middle')).toHaveAccessibleName('2 comments');
    expect(badge('Middle')).toHaveAttribute('data-state', 'read');
    expect(badge('Start')).toHaveAccessibleName('4 comments');

    await openOn('Start');
    await waitFor(() => expect(rowIds()).toEqual(['t-entry', 't-split']));
    await user.click(button('Show 1 resolved'));
    await waitFor(() => expect(rowIds()).toEqual(['t-entry', 't-split', 't-old']));
    expect(
      within(within(drawer()).getByRole('list', { name: 'Resolved discussions' })).getAllByTestId(
        'board-discussion-row',
      ),
    ).toEqual([row('t-old')]);
    await user.click(button('Hide resolved'));
    expect(rowIds()).toEqual(['t-entry', 't-split']);

    // One discussion left once the resolved one is set aside: it opens
    // directly.
    await openOn('Middle');
    await waitFor(() => expect(openDiscussions()).toEqual(['t-middle']));
    expect(rowIds()).toEqual([]);
    // The list is still there to reach the resolved one.
    await user.click(button('All discussions'));
    await waitFor(() => expect(rowIds()).toEqual(['t-middle']));
    expect(button('Show 1 resolved')).toBeInTheDocument();
  });

  it('offers Reopen in place of the reply input of a resolved discussion', async () => {
    await showBoard();
    const user = userEvent.setup();
    await openOn('Start');
    await waitFor(() => expect(rowIds()).toHaveLength(2));
    await user.click(button('Show 1 resolved'));
    await user.click(row('t-old'));

    await waitFor(() => expect(openDiscussions()).toEqual(['t-old']));
    await within(drawer()).findByText('Then drop it.');
    expect(input()).toBeNull();
    expect(within(drawer()).getByTestId('board-comment-resolved')).toHaveTextContent(
      'Resolved. Reopen it to reply.',
    );
    expect(button('Reopen')).toHaveFocus();
    expect(noButton('Resolve')).toBeNull();
    // Back to the list, with the resolved discussions shown.
    expect(button('All discussions')).toBeInTheDocument();

    await user.click(button('Reopen'));
    await waitFor(() => expect(input()).toHaveAccessibleName('Reply'));
    expect(input()).toHaveFocus();
    expect(within(drawer()).queryByTestId('board-comment-resolved')).toBeNull();
    expect(noButton('Reopen')).toBeNull();
    expect(button('Resolve')).toBeInTheDocument();
    // Reopened, it awaits the agent's reply, and comes first.
    await user.click(button('All discussions'));
    await waitFor(() => expect(rowIds()).toEqual(['t-old', 't-entry', 't-split']));
    expect(noButton('Show 1 resolved')).toBeNull();
  });
});
