import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockBoardFile } from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
import { board, renderPane, stubBoardBrowser, warmUpLayout } from './BoardPane.testkit';
import { forgetKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import {
  BOARD_CHOICE_STORAGE_KEY,
  forgetBoardChoices,
  reloadBoardChoices,
} from './useSessionBoard';

/**
 * The board pane's tabs, against the mock backend: one tab per board in the
 * server's order, how the tabs name boards and cut long titles, scrolling the
 * chosen tab into view, and remembering the chosen board across reloads.
 */

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
const scrollIntoView = vi.fn();
const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpLayout();
  Element.prototype.scrollIntoView = scrollIntoView as Element['scrollIntoView'];
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  forgetBoardLayouts();
  forgetKeptViews();
});
afterAll(() => {
  server.close();
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

beforeEach(() => {
  scrollIntoView.mockClear();
  forgetBoardLayouts();
  forgetBoardChoices();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

function setBoards(files: MockBoardFile[]) {
  mockApi.setBoardFiles(SESSION_ID, files);
}

/** The pane's tabs' names, in order. */
function tabNames(): (string | null)[] {
  return within(screen.getByRole('tablist'))
    .getAllByRole('tab')
    .map((tab) => tab.textContent);
}

/** Unmount the pane and mount it again with fresh in-memory state, as a page reload would. */
function reload() {
  cleanup();
  reloadBoardChoices();
  renderPane();
}

const TWO_BOARDS: MockBoardFile[] = [
  { path: 'a.board.json', board: board('b-a', 'Orders', ['Cart']) },
  { path: 'b.board.json', board: board('b-b', 'Billing', ['Invoice']) },
];

describe('BoardPane tabs', () => {
  it('shows a single board as one chosen tab', async () => {
    setBoards([{ path: 'flow.board.json', board: board('b-1', 'Flow', ['Start', 'End']) }]);
    renderPane();

    expect(await screen.findByText('Start')).toBeInTheDocument();
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toHaveTextContent('Flow');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('board-title')).not.toBeInTheDocument();
  });

  it('switches to the board whose tab is chosen', async () => {
    setBoards(TWO_BOARDS);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    expect(tabNames()).toEqual(['Orders', 'Billing']);
    expect(screen.getByRole('tab', { name: 'Orders' })).toHaveAttribute('aria-selected', 'true');

    await userEvent.click(screen.getByRole('tab', { name: 'Billing' }));

    expect(await screen.findByText('Invoice')).toBeInTheDocument();
    expect(screen.queryByText('Cart')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Billing' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Orders' })).toHaveAttribute('aria-selected', 'false');
  });

  it('keeps the server’s order and adds the path to titles two boards share', async () => {
    setBoards([
      { path: 'a.board.json', board: board('b-a', 'Orders', ['Cart']) },
      { path: 'b.board.json', board: board('b-b', 'Billing', ['Invoice']) },
      { path: 'c/a.board.json', board: board('b-c', 'Orders', ['Refund']) },
    ]);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();

    expect(tabNames()).toEqual(['Orders (a.board.json)', 'Billing', 'Orders (c/a.board.json)']);
  });

  it('cuts a long title at a fixed width, with the full title and the path in its tooltip', async () => {
    const title = 'A very long board title that does not fit in one tab of the pane';
    setBoards([{ path: 'docs/long.board.json', board: board('b-1', title, ['Start']) }]);
    renderPane();
    expect(await screen.findByText('Start')).toBeInTheDocument();

    const tab = screen.getByRole('tab', { name: title });
    expect(tab).toHaveClass('max-w-48');
    expect(within(tab).getByText(title)).toHaveClass('truncate');
    expect(tab).toHaveAttribute('title', `${title}\ndocs/long.board.json`);
  });

  it('scrolls the row sideways rather than wrapping, and brings the chosen tab into view', async () => {
    setBoards(TWO_BOARDS);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    const tablist = screen.getByRole('tablist');
    expect(tablist).toHaveClass('flex-nowrap', 'overflow-x-auto');
    for (const tab of within(tablist).getAllByRole('tab')) {
      expect(tab).toHaveClass('shrink-0');
    }
    // It has no scrollbar, so a plain wheel moves it; a sideways one already does.
    fireEvent.wheel(tablist, { deltaY: 40 });
    expect(tablist.scrollLeft).toBe(40);
    fireEvent.wheel(tablist, { deltaX: 25, deltaY: 5 });
    expect(tablist.scrollLeft).toBe(40);

    scrollIntoView.mockClear();
    await userEvent.click(screen.getByRole('tab', { name: 'Billing' }));

    const billing = screen.getByRole('tab', { name: 'Billing' });
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(billing);
  });

  it('shows the chosen board again after a reload', async () => {
    setBoards(TWO_BOARDS);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    expect(await screen.findByText('Invoice')).toBeInTheDocument();

    reload();

    expect(await screen.findByText('Invoice')).toBeInTheDocument();
    expect(screen.queryByText('Cart')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Billing' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the first board after a reload when the chosen one is gone', async () => {
    setBoards(TWO_BOARDS);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    expect(await screen.findByText('Invoice')).toBeInTheDocument();

    setBoards([
      TWO_BOARDS[0],
      { path: 'c.board.json', board: board('b-c', 'Shipping', ['Parcel']) },
    ]);
    reload();

    expect(await screen.findByText('Cart')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Orders' })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the choice in memory when storage refuses it', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      setBoards(TWO_BOARDS);
      renderPane();
      expect(await screen.findByText('Cart')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('tab', { name: 'Billing' }));

      expect(await screen.findByText('Invoice')).toBeInTheDocument();
      expect(window.localStorage.getItem(BOARD_CHOICE_STORAGE_KEY)).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });
});
