import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
import {
  board,
  drawingReady,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Changing a board's title from its tab, against the mock backend: a
 * double-click opens the title in place, Enter writes it and the tab shows
 * it, Escape and an empty title write nothing, and Ctrl+Z gives the old
 * title back.
 */

const PATH = 'flow.board.json';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The batches the pane posted, in order. */
const posted = recordBoardOps(server);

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
});
afterAll(() => server.close());

beforeEach(() => {
  posted.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetPersonRevisions();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

/** Show the board `Flow` and wait for it to be drawn. */
async function showBoard() {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board('b-1', 'Flow', ['Start', 'End']) },
  ]);
  renderPane();
  await screen.findByText('Start');
  await drawingReady();
}

/** The board's tab. */
function tab(): HTMLElement {
  return screen.getByTestId(`board-tab-${PATH}`);
}

type User = ReturnType<typeof userEvent.setup>;

/** Double-click the tab and type `keys` into its title, cleared first. */
async function editTitle(user: User, keys: string) {
  await user.dblClick(tab());
  const input = await screen.findByTestId('board-title-input');
  expect(input).toHaveValue('Flow');
  expect(input).toHaveFocus();
  await user.clear(input);
  await user.keyboard(keys);
}

describe('BoardPane board title', () => {
  it('writes the title typed into a double-clicked tab, which then shows it', async () => {
    await showBoard();
    const user = userEvent.setup();

    await editTitle(user, 'Checkout{Enter}');

    await waitFor(() => expect(posted).toEqual([[{ op: 'set-board', title: 'Checkout' }]]));
    await waitFor(() => expect(tab()).toHaveTextContent('Checkout'));
    expect(tab()).toHaveAttribute('title', `Checkout\n${PATH}`);
    expect(screen.queryByTestId('board-title-input')).not.toBeInTheDocument();
  });

  it('writes nothing when the edit is cancelled with Escape', async () => {
    await showBoard();
    const user = userEvent.setup();

    await editTitle(user, 'Checkout{Escape}');

    expect(screen.queryByTestId('board-title-input')).not.toBeInTheDocument();
    expect(tab()).toHaveTextContent('Flow');
    await settle();
    expect(posted).toEqual([]);
  });

  it('writes nothing for an empty title, or the same one', async () => {
    await showBoard();
    const user = userEvent.setup();

    await editTitle(user, '   {Enter}');
    expect(screen.queryByTestId('board-title-input')).not.toBeInTheDocument();
    expect(tab()).toHaveTextContent('Flow');

    await editTitle(user, 'Flow{Enter}');
    await settle();
    expect(posted).toEqual([]);
  });

  it('gives the old title back with Ctrl+Z, and the new one with Ctrl+Shift+Z', async () => {
    await showBoard();
    const user = userEvent.setup();
    await editTitle(user, 'Checkout{Enter}');
    await waitFor(() => expect(tab()).toHaveTextContent('Checkout'));
    // Confirming hands the focus to the drawing, whose keys undo.
    expect(screen.getByTestId('board-view')).toHaveFocus();

    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toEqual([{ op: 'set-board', title: 'Flow' }]);
    await waitFor(() => expect(tab()).toHaveTextContent('Flow'));

    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => expect(posted).toHaveLength(3));
    expect(posted[2]).toEqual([{ op: 'set-board', title: 'Checkout' }]);
    await waitFor(() => expect(tab()).toHaveTextContent('Checkout'));
  });
});
