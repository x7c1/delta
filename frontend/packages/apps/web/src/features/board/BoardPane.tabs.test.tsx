import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision, type MockBoardFile } from '@delta/api-mocks';
import { queryKeys } from '@delta/api-client';
import type { BoardListResponse } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  board,
  deliverBoardChanged,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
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
 * chosen tab into view, remembering the chosen board across reloads, and
 * revalidating the list by its version.
 */

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
const scrollIntoView = vi.fn();
/** The list reads the mock answered, in order: what each held and its status. */
const listReads: { ifNoneMatch: string | null; status: number }[] = [];
const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  server.events.on('response:mocked', ({ request, response }) => {
    if (new URL(request.url).pathname.endsWith('/boards')) {
      listReads.push({
        ifNoneMatch: request.headers.get('If-None-Match'),
        status: response.status,
      });
    }
  });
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
  listReads.length = 0;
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

  it('fades the row out at the ends with more tabs past them', async () => {
    setBoards(TWO_BOARDS);
    renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    const tablist = screen.getByRole('tablist');
    expect(tablist.style.maskImage).toBe('');

    // jsdom lays nothing out: a row of 500px in 200px.
    Object.defineProperty(tablist, 'scrollWidth', { value: 500 });
    Object.defineProperty(tablist, 'clientWidth', { value: 200 });
    const scrollTo = (left: number) => {
      tablist.scrollLeft = left;
      fireEvent.scroll(tablist);
    };
    const faded = () => [
      tablist.style.maskImage.includes('right, transparent'),
      tablist.style.maskImage.endsWith('transparent)'),
    ];
    scrollTo(0);
    expect(faded()).toEqual([false, true]);
    scrollTo(100);
    expect(faded()).toEqual([true, true]);
    scrollTo(300);
    expect(faded()).toEqual([true, false]);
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

  it('revalidates the list by its version and keeps it on a 304', async () => {
    setBoards(TWO_BOARDS);
    const queryClient = renderPane();
    expect(await screen.findByText('Cart')).toBeInTheDocument();
    const listKey = queryKeys.sessionBoards(SESSION_ID);
    const held = queryClient.getQueryData<BoardListResponse>(listKey);
    expect(held?.version).toBeTruthy();
    expect(listReads).toEqual([{ ifNoneMatch: null, status: 200 }]);

    // A board's content changes, but not the list: the pane sends the version
    // it holds and keeps the very same list.
    const changed = board('b-a', 'Orders', ['Cart', 'Checkout']);
    setBoards([{ path: 'a.board.json', board: changed }, TWO_BOARDS[1]]);
    deliverBoardChanged(queryClient, 'a.board.json', mockBoardRevision(changed));

    await waitFor(() =>
      expect(listReads).toEqual([
        { ifNoneMatch: null, status: 200 },
        { ifNoneMatch: `"${held?.version}"`, status: 304 },
      ]),
    );
    expect(queryClient.getQueryData(listKey)).toBe(held);
    expect(tabNames()).toEqual(['Orders', 'Billing']);

    // A board added changes the list: the held version reads the new one.
    const added = board('b-c', 'Shipping', ['Parcel']);
    setBoards([
      { path: 'a.board.json', board: changed },
      TWO_BOARDS[1],
      { path: 'c.board.json', board: added },
    ]);
    deliverBoardChanged(queryClient, 'c.board.json', mockBoardRevision(added));

    expect(await screen.findByRole('tab', { name: 'Shipping' })).toBeInTheDocument();
    expect(listReads[2]).toEqual({ ifNoneMatch: `"${held?.version}"`, status: 200 });
    expect(queryClient.getQueryData<BoardListResponse>(listKey)?.version).not.toBe(
      held?.version,
    );
  });
});
