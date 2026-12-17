import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import {
  SESSION_ID,
  createMockApi,
  mockBoardRevision,
  type MockBoardFile,
} from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { Board } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { applySessionEvent } from '../../data/applySessionEvent';
import { useNavStore } from '../../store/navStore';
import { BoardPane } from './BoardPane';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * The board pane against the mock backend's two board routes: what it shows
 * for no board, one board and several, a board the server cannot read, and how
 * it follows a board that changes.
 */

// Every layout the pane computes, so a test can tell a revalidation that found
// nothing new from one that laid the board out again.
const { layoutSpy } = vi.hoisted(() => ({ layoutSpy: { calls: 0 } }));
vi.mock('./layout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./layout')>();
  return {
    ...actual,
    layout: (...args: Parameters<typeof actual.layout>) => {
      layoutSpy.calls += 1;
      return actual.layout(...args);
    },
  };
});

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** Statuses of the board reads the mock answered, in order. */
const boardReads: number[] = [];

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
  server.events.on('response:mocked', ({ request, response }) => {
    if (new URL(request.url).pathname.endsWith('/board')) {
      boardReads.push(response.status);
    }
  });
  // jsdom has no `matchMedia`; nothing here prefers reduced motion.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // jsdom has no 2D canvas; the measurer gets a fixed-advance font.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        font: '',
        measureText: (text: string) => ({ width: text.length * 7 }),
      }) as unknown as CanvasRenderingContext2D,
  );
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(() => {
  layoutSpy.calls = 0;
  boardReads.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

function board(id: string, title: string, labels: string[]): Board {
  return {
    id,
    title,
    nodes: labels.map((label, index) => ({
      id: `n${index}`,
      label,
      note: index === 0 ? `about ${label}` : null,
    })),
    edges: labels.slice(1).map((_, index) => ({
      id: `e${index}`,
      from: `n${index}`,
      to: `n${index + 1}`,
      label: index === 0 ? 'leads to' : null,
    })),
  };
}

function setBoards(files: MockBoardFile[]) {
  mockApi.setBoardFiles(SESSION_ID, files);
}

function renderPane() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <BoardPane sessionId={SESSION_ID} />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

/** Deliver a `board_changed` for the focused session, as `/ws` would. */
function deliverBoardChanged(
  queryClient: QueryClient,
  path: string,
  revision: string,
) {
  act(() => {
    applySessionEvent(
      { kind: 'board_changed', session_id: SESSION_ID, path, revision },
      queryClient,
      null,
      SESSION_ID,
    );
  });
}

describe('BoardPane', () => {
  it('says the session has no board yet, and that the agent can draw one', async () => {
    setBoards([]);
    renderPane();

    const empty = await screen.findByTestId('board-empty');
    expect(empty).toHaveTextContent('This session has no board yet.');
    expect(empty).toHaveTextContent('Ask the agent to draw one');
    expect(screen.queryByTestId('board-picker')).not.toBeInTheDocument();
  });

  it('shows a single board by its title, without a picker', async () => {
    setBoards([
      { path: 'flow.board.json', board: board('b-1', 'Flow', ['Start', 'End']) },
    ]);
    renderPane();

    expect(await screen.findByText('Start')).toBeInTheDocument();
    expect(screen.getByText('about Start')).toBeInTheDocument();
    expect(screen.getByText('End')).toBeInTheDocument();
    expect(screen.getByTestId('board-title')).toHaveTextContent('Flow');
    expect(screen.queryByTestId('board-picker')).not.toBeInTheDocument();
  });

  it('offers a picker for several boards and remembers the choice', async () => {
    setBoards([
      { path: 'a.board.json', board: board('b-a', 'Orders', ['Cart']) },
      { path: 'b.board.json', board: board('b-b', 'Billing', ['Invoice']) },
      { path: 'c/a.board.json', board: board('b-c', 'Orders', ['Refund']) },
    ]);
    renderPane();

    const picker = await screen.findByTestId('board-picker');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Orders (a.board.json)',
      'Billing',
      'Orders (c/a.board.json)',
    ]);
    expect(await screen.findByText('Cart')).toBeInTheDocument();

    await userEvent.selectOptions(picker, 'b.board.json');

    expect(await screen.findByText('Invoice')).toBeInTheDocument();
    expect(screen.queryByText('Cart')).not.toBeInTheDocument();
  });

  it('shows the server’s message and the path for a board it cannot read', async () => {
    setBoards([
      {
        path: 'docs/broken.board.json',
        unreadable: {
          kind: 'invalid_json',
          error: 'not valid JSON: expected value at line 1 column 1',
        },
      },
    ]);
    renderPane();

    const error = await screen.findByTestId('board-error');
    expect(error).toHaveTextContent('docs/broken.board.json');
    expect(error).toHaveTextContent(
      'not valid JSON: expected value at line 1 column 1',
    );
    expect(screen.queryByTestId('board-view')).not.toBeInTheDocument();
  });

  it('refetches the shown board on board_changed and draws the changed label', async () => {
    const before = board('b-1', 'Flow', ['Start', 'End']);
    setBoards([{ path: 'flow.board.json', board: before }]);
    const queryClient = renderPane();
    expect(await screen.findByText('Start')).toBeInTheDocument();

    const after = board('b-1', 'Flow', ['Begin', 'End']);
    setBoards([{ path: 'flow.board.json', board: after }]);
    deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(after));

    expect(await screen.findByText('Begin')).toBeInTheDocument();
    expect(screen.queryByText('Start')).not.toBeInTheDocument();
    expect(layoutSpy.calls).toBe(2);
  });

  it('does not lay the board out again when revalidating answers 304', async () => {
    const unchanged = board('b-1', 'Flow', ['Start', 'End']);
    setBoards([{ path: 'flow.board.json', board: unchanged }]);
    const queryClient = renderPane();
    expect(await screen.findByText('Start')).toBeInTheDocument();
    await waitFor(() => expect(layoutSpy.calls).toBe(1));

    // An event whose revision the pane does not hold, for a file that did not
    // change after all (it was written back as it was): the read revalidates.
    deliverBoardChanged(queryClient, 'flow.board.json', 'some-other-revision');

    await waitFor(() => expect(boardReads).toEqual([200, 304]));
    expect(screen.getByText('Start')).toBeInTheDocument();
    expect(layoutSpy.calls).toBe(1);
  });

  it('refreshes only the list when a board not shown changes', async () => {
    const shown = board('b-1', 'Flow', ['Start', 'End']);
    setBoards([{ path: 'flow.board.json', board: shown }]);
    const queryClient = renderPane();
    expect(await screen.findByText('Start')).toBeInTheDocument();

    // The agent creates a second board.
    const created = board('b-2', 'Plan', ['Idea']);
    setBoards([
      { path: 'flow.board.json', board: shown },
      { path: 'plan.board.json', board: created },
    ]);
    deliverBoardChanged(queryClient, 'plan.board.json', mockBoardRevision(created));

    const picker = await screen.findByTestId('board-picker');
    expect(picker).toHaveValue('flow.board.json');
    expect(boardReads).toEqual([200]);
    expect(layoutSpy.calls).toBe(1);
  });

  it('closes from its header', async () => {
    setBoards([]);
    renderPane();

    await userEvent.click(await screen.findByRole('button', { name: 'Close board' }));

    expect(useNavStore.getState().boardOpenBySession[SESSION_ID]).toBe(false);
  });
});
