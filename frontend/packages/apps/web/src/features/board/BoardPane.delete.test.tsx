import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockBoardFile } from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
import { applySessionEvent } from '../../data/applySessionEvent';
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
 * Deleting a board from its tab, against the mock backend: the `×` shows only
 * while its tab is hovered or focused, a confirmation dialog stands before
 * the delete, the chosen tab moves to a neighbour, the last board leaves the
 * empty state, a delete is not undone by Ctrl+Z, and another pane drops the
 * tab on `board_deleted`.
 */

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The board paths the pane asked to delete, in order. */
const deleted: string[] = [];
/** The batches the pane posted, in order. */
const posted = recordBoardOps(server);
server.events.on('request:start', ({ request }) => {
  const url = new URL(request.url);
  if (request.method === 'DELETE' && url.pathname.endsWith('/board')) {
    deleted.push(url.searchParams.get('path') ?? '');
  }
});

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
  deleted.length = 0;
  posted.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetPersonRevisions();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

const THREE_BOARDS: MockBoardFile[] = [
  { path: 'a.board.json', board: board('b-a', 'Orders', ['Cart']) },
  { path: 'b.board.json', board: board('b-b', 'Billing', ['Invoice']) },
  { path: 'c.board.json', board: board('b-c', 'Shipping', ['Parcel']) },
];

/** Show `files`, with the tab at `chosen` chosen, and wait for its drawing. */
async function showBoards(files: MockBoardFile[], chosen: string, shownLabel: string) {
  mockApi.setBoardFiles(SESSION_ID, files);
  const queryClient = renderPane();
  await screen.findByTestId(`board-tab-${files[0].path}`);
  fireEvent.click(screen.getByTestId(`board-tab-${chosen}`));
  await screen.findByText(shownLabel);
  await drawingReady();
  return queryClient;
}

function tab(path: string): HTMLElement {
  return screen.getByTestId(`board-tab-${path}`);
}

/** The tab's `×`, shown or not. */
function deleteButton(path: string): HTMLElement {
  return screen.getByTestId(`board-tab-delete-${path}`);
}

/** The tabs' names, in order. */
function tabNames(): (string | null)[] {
  return within(screen.getByRole('tablist'))
    .getAllByRole('tab')
    .map((element) => element.textContent);
}

/** Hover the tab at `path` and press its `×`. */
async function pressDelete(user: ReturnType<typeof userEvent.setup>, path: string) {
  await user.hover(tab(path));
  await user.click(screen.getByRole('button', { name: /^Delete board / }));
}

describe('BoardPane deleting a board', () => {
  it('shows a tab’s × only while the tab is hovered or has the focus', async () => {
    await showBoards(THREE_BOARDS, 'a.board.json', 'Cart');
    const user = userEvent.setup();

    for (const { path } of THREE_BOARDS) {
      expect(deleteButton(path)).not.toBeVisible();
    }
    expect(screen.queryByRole('button', { name: /^Delete board / })).toBeNull();

    await user.hover(tab('b.board.json'));
    expect(deleteButton('b.board.json')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Delete board / })).toBe(
      deleteButton('b.board.json'),
    );
    expect(deleteButton('b.board.json')).toHaveAccessibleName('Delete board Billing');
    expect(deleteButton('a.board.json')).not.toBeVisible();
    await user.unhover(tab('b.board.json'));
    expect(deleteButton('b.board.json')).not.toBeVisible();

    // The keyboard reaches it from its tab, and it stays while focused.
    act(() => tab('c.board.json').focus());
    expect(deleteButton('c.board.json')).toBeVisible();
    expect(deleteButton('c.board.json')).toHaveAccessibleName('Delete board Shipping');
    await user.tab();
    expect(deleteButton('c.board.json')).toHaveFocus();
    await user.tab();
    expect(deleteButton('c.board.json')).not.toBeVisible();
  });

  it('deletes nothing when the dialog is cancelled', async () => {
    await showBoards(THREE_BOARDS, 'a.board.json', 'Cart');
    const user = userEvent.setup();

    await pressDelete(user, 'b.board.json');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Billing');
    expect(dialog).toHaveTextContent('b.board.json');
    expect(dialog).toHaveTextContent('The file is deleted');
    expect(dialog).toHaveTextContent('Ctrl+Z cannot bring it back');

    await user.click(screen.getByTestId('board-delete-cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await pressDelete(user, 'b.board.json');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await settle();
    expect(deleted).toEqual([]);
    expect(tabNames()).toEqual(['Orders', 'Billing', 'Shipping']);
  });

  it('deletes the chosen board on confirming and shows its right neighbour', async () => {
    await showBoards(THREE_BOARDS, 'b.board.json', 'Invoice');
    const user = userEvent.setup();

    await pressDelete(user, 'b.board.json');
    await user.click(await screen.findByTestId('board-delete-confirm'));

    await waitFor(() => expect(deleted).toEqual(['b.board.json']));
    await waitFor(() => expect(tabNames()).toEqual(['Orders', 'Shipping']));
    expect(tab('c.board.json')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Parcel')).toBeInTheDocument();
  });

  it('shows the left neighbour when the deleted chosen tab was the last', async () => {
    await showBoards(THREE_BOARDS, 'c.board.json', 'Parcel');
    const user = userEvent.setup();

    await pressDelete(user, 'c.board.json');
    await user.click(await screen.findByTestId('board-delete-confirm'));

    await waitFor(() => expect(tabNames()).toEqual(['Orders', 'Billing']));
    expect(tab('b.board.json')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Invoice')).toBeInTheDocument();
    expect(deleted).toEqual(['c.board.json']);
  });

  it('keeps the chosen board when another tab is deleted, and undo does not bring it back', async () => {
    await showBoards(THREE_BOARDS, 'a.board.json', 'Cart');
    const user = userEvent.setup();

    await pressDelete(user, 'c.board.json');
    await user.click(await screen.findByTestId('board-delete-confirm'));
    await waitFor(() => expect(tabNames()).toEqual(['Orders', 'Billing']));
    expect(tab('a.board.json')).toHaveAttribute('aria-selected', 'true');

    act(() => screen.getByTestId('board-view').focus());
    await user.keyboard('{Control>}z{/Control}');
    await settle();
    expect(posted).toEqual([]);
    expect(tabNames()).toEqual(['Orders', 'Billing']);
  });

  it('shows the empty state once the only board is deleted', async () => {
    await showBoards([THREE_BOARDS[0]], 'a.board.json', 'Cart');
    const user = userEvent.setup();

    await pressDelete(user, 'a.board.json');
    await user.click(await screen.findByTestId('board-delete-confirm'));

    expect(await screen.findByTestId('board-empty')).toHaveTextContent(
      'This session has no board yet.',
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(deleted).toEqual(['a.board.json']);
  });

  it('drops a board deleted elsewhere on its board_deleted event', async () => {
    const queryClient = await showBoards(THREE_BOARDS, 'a.board.json', 'Cart');

    // Deleted by the agent, or by a person in another pane.
    mockApi.setBoardFiles(SESSION_ID, [THREE_BOARDS[0], THREE_BOARDS[2]]);
    act(() => {
      applySessionEvent(
        { kind: 'board_deleted', session_id: SESSION_ID, path: 'b.board.json', author: 'agent' },
        queryClient,
        null,
        SESSION_ID,
      );
    });

    await waitFor(() => expect(tabNames()).toEqual(['Orders', 'Shipping']));
    expect(deleted).toEqual([]);
  });
});
