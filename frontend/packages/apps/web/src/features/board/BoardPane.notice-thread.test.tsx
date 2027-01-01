import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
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
 * Which conversation thread a comment written in the drawer names, so that
 * the agent's notice of it lands there: the one open in the transcript at the
 * moment of sending, or none when no thread of the session is open.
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
    activeThreadId: null,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

/** Show Start → End with no discussions, and open the drawer on End. */
async function openDrawerOnEnd(): Promise<void> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, []);
  renderPane();
  await screen.findByText('Start');
  await drawingReady();
  click(flowNode(node('End')));
  await userEvent.setup().click(screen.getByRole('button', { name: 'Discussions' }));
}

function commentInput(): HTMLTextAreaElement {
  return screen.getByTestId('board-comment-input') as HTMLTextAreaElement;
}

/**
 * Put `text` in the drawer and send it with Ctrl+Enter, waiting for the
 * `count`th request. Pasted rather than typed key by key: what is checked is
 * the thread the send names, and typing each key costs more than the rest of
 * the test on a busy machine.
 */
async function send(text: string, count: number): Promise<void> {
  const user = userEvent.setup();
  await user.click(commentInput());
  await user.paste(text);
  await user.keyboard('{Control>}{Enter}{/Control}');
  await waitFor(() => expect(discussionRequests).toHaveLength(count));
  await waitFor(() => expect(commentInput()).toHaveValue(''));
}

describe('BoardPane comments and the conversation thread', () => {
  it('names the conversation thread open at the moment of sending, starting and replying', async () => {
    await openDrawerOnEnd();
    // The thread opened after the drawer rendered is the one named.
    act(() => useNavStore.setState({ activeThreadId: 7 }));
    await send('Is this the end?', 1);
    expect(discussionRequests[0]).toEqual({
      method: 'POST',
      route: 'discussions',
      body: {
        target: { kind: 'node', id: 'n1' },
        body: 'Is this the end?',
        conversation_thread_id: 7,
      },
    });
    await within(screen.getByTestId('board-comment-drawer')).findByText('Is this the end?');

    act(() => useNavStore.setState({ activeThreadId: 9 }));
    await send('Never mind.', 2);
    expect(discussionRequests[1].route).toMatch(/^discussions\/t-mock[0-9a-f]+\/comments$/);
    expect(discussionRequests[1].body).toEqual({ body: 'Never mind.', conversation_thread_id: 9 });
  });

  it('names no conversation thread when none of the session is open', async () => {
    await openDrawerOnEnd();
    await send('No thread open.', 1);
    expect(discussionRequests[0].body).toEqual({
      target: { kind: 'node', id: 'n1' },
      body: 'No thread open.',
    });

    // Another session focused: its thread is not this session's.
    act(() => useNavStore.setState({ focusedSessionId: 'sess-other', activeThreadId: 3 }));
    await send('Still none.', 2);
    expect(discussionRequests[1].body).toEqual({ body: 'Still none.' });
  });
});
