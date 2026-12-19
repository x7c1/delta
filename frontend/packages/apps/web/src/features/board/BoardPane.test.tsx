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
import {
  act,
  cleanup,
  isInaccessible,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import {
  SESSION_ID,
  applyMockBoardOps,
  createMockApi,
  mockBoardRevision,
  type MockBoardFile,
} from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { Board, SaveBoardLayoutRequest } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  board,
  deliverBoardChanged,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { LAYOUT_ENGINE, keptLayout, type BoardLayout } from './layout';
import { forgetBoardLayouts } from './useBoardLayout';
import { REMOVAL_MS } from './removals';
import { MARK_MS } from './useChangeMarks';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * The board pane against the mock backend's board routes: what it shows for
 * no board, one board and several, a board the server cannot read, how it
 * follows a board that changes (showing what it removes in place first), and
 * how it keeps a board's layout across reloads.
 */

// Every layout the pane computes, so a test can tell a revalidation that found
// nothing new from one that laid the board out again, and see what each run
// started from and placed.
const { layoutSpy } = vi.hoisted(() => ({
  layoutSpy: {
    calls: 0,
    runs: [] as {
      previous: import('./layout').BoardLayout | null;
      result: import('./layout').BoardLayout;
    }[],
  },
}));
vi.mock('./layout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./layout')>();
  return {
    ...actual,
    layout: async (...args: Parameters<typeof actual.layout>) => {
      layoutSpy.calls += 1;
      const result = await actual.layout(...args);
      layoutSpy.runs.push({ previous: args[2], result });
      return result;
    },
  };
});

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** Statuses of the board reads the mock answered, in order. */
const boardReads: number[] = [];
/** The bodies of the layout saves the mock answered, in order. */
const layoutSaves: SaveBoardLayoutRequest[] = [];

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  server.events.on('response:mocked', ({ request, response }) => {
    if (new URL(request.url).pathname.endsWith('/board')) {
      boardReads.push(response.status);
    }
  });
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'PUT' && request.url.endsWith('/layout')) {
      void request
        .clone()
        .json()
        .then((body) => layoutSaves.push(body as SaveBoardLayoutRequest));
    }
  });
  stubBoardBrowser();
  await warmUpLayout();
});
afterEach(() => {
  server.resetHandlers();
  // No save left waiting to fire after the test.
  forgetBoardLayouts();
});
afterAll(() => server.close());

beforeEach(() => {
  layoutSpy.calls = 0;
  layoutSpy.runs.length = 0;
  boardReads.length = 0;
  layoutSaves.length = 0;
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

/** The label box of the edge labelled `text`. */
function edgeLabel(text: string): HTMLElement {
  const label = screen.getByText(text).closest<HTMLElement>('.delta-board-edge-label');
  expect(label).not.toBeNull();
  return label as HTMLElement;
}

/** How many highlight copies (route, arrowhead) are drawn over edge `id`. */
function highlights(id: string): number {
  return screen
    .getByTestId(`rf__edge-${id}`)
    .querySelectorAll('.delta-board-edge-hover, .delta-board-arrow-hover').length;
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

  it('highlights the edge whose label the pointer is over, and only that edge', async () => {
    const flow = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
    flow.edges[1].label = 'then';
    setBoards([{ path: 'flow.board.json', board: flow }]);
    renderPane();
    await screen.findByText('leads to');
    const label = edgeLabel('leads to');
    const user = userEvent.setup();

    await user.hover(label);

    // The route and the arrowhead of e0, and its label; nothing of e1.
    expect(highlights('e0')).toBe(2);
    expect(label).toHaveAttribute('data-hovered', 'true');
    expect(label).toHaveClass('delta-board-hovered');
    expect(highlights('e1')).toBe(0);
    expect(edgeLabel('then')).not.toHaveAttribute('data-hovered');

    await user.unhover(label);

    // All of it goes together.
    expect(highlights('e0')).toBe(0);
    expect(label).not.toHaveAttribute('data-hovered');
    expect(label).not.toHaveClass('delta-board-hovered');
  });

  it('highlights an edge while the pointer is over its route', async () => {
    setBoards([
      { path: 'flow.board.json', board: board('b-1', 'Flow', ['Start', 'Middle', 'End']) },
    ]);
    renderPane();
    expect(await screen.findByText('leads to')).toBeInTheDocument();
    const route = screen
      .getByTestId('rf__edge-e1')
      .querySelector('.react-flow__edge-interaction');
    expect(route).not.toBeNull();
    const user = userEvent.setup();

    await user.hover(route as Element);

    expect(highlights('e1')).toBe(2);
    expect(highlights('e0')).toBe(0);
    expect(edgeLabel('leads to')).not.toHaveAttribute('data-hovered');

    await user.unhover(route as Element);

    expect(highlights('e1')).toBe(0);
  });

  describe('change marks', () => {
    beforeEach(() => {
      // Time runs on its own, so the mock and React Query work as usual, and
      // the test jumps past the mark's duration.
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const node = (label: string) =>
      screen
        .getAllByTestId('board-node')
        .find((element) => element.textContent?.includes(label));
    const marked = (testId: string) =>
      screen
        .queryAllByTestId(testId)
        .filter((element) => element.dataset.changed === 'true');

    it('marks nothing on the first board shown', async () => {
      setBoards([
        { path: 'flow.board.json', board: board('b-1', 'Flow', ['Start', 'End']) },
      ]);
      renderPane();
      expect(await screen.findByText('Start')).toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(marked('board-node')).toEqual([]);
      expect(marked('board-edge-arrow')).toEqual([]);
    });

    it('marks what an update added or changed, then lets the mark go', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();

      // n1 renamed, n3 and the edge n2 > n3 (e2) added; e0 gets a new label.
      const after = board('b-1', 'Flow', ['Start', 'Mid', 'End', 'Extra']);
      after.edges[0].label = 'goes to';
      setBoards([{ path: 'flow.board.json', board: after }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(after));
      expect(await screen.findByText('Extra')).toBeInTheDocument();

      await waitFor(() => expect(marked('board-node')).toHaveLength(2));
      expect(node('Mid')).toHaveAttribute('data-changed', 'true');
      expect(node('Extra')).toHaveAttribute('data-changed', 'true');
      expect(node('Start')).not.toHaveAttribute('data-changed');
      expect(node('End')).not.toHaveAttribute('data-changed');
      expect(
        screen.getByTestId('rf__edge-e0').querySelector('.delta-board-changed'),
      ).not.toBeNull();
      expect(
        screen.getByTestId('rf__edge-e2').querySelector('.delta-board-changed'),
      ).not.toBeNull();
      expect(
        screen.getByTestId('rf__edge-e1').querySelector('.delta-board-changed'),
      ).toBeNull();
      expect(marked('board-edge-label').map((label) => label.textContent)).toEqual([
        'goes to',
      ]);

      await act(() => vi.advanceTimersByTimeAsync(MARK_MS));

      expect(marked('board-node')).toEqual([]);
      expect(marked('board-edge-arrow')).toEqual([]);
      expect(marked('board-edge-label')).toEqual([]);
    });

    it('draws an edge the agent moved between its new ends, marked, from the picture before', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();
      await waitFor(() => expect(layoutSpy.runs).toHaveLength(1));
      const placedBefore = layoutSpy.runs[0].result;

      // The agent moves e0 (Start > Middle) to Start > End, keeping its id.
      const { board: after } = applyMockBoardOps(
        before,
        [{ op: 'set-edge', id: 'e0', to: 'n2' }],
        () => 'unused',
      );
      setBoards([{ path: 'flow.board.json', board: after }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(after));

      await waitFor(() =>
        expect(
          screen.getByTestId('rf__edge-e0').querySelector('.delta-board-changed'),
        ).not.toBeNull(),
      );
      expect(
        screen.getByTestId('rf__edge-e1').querySelector('.delta-board-changed'),
      ).toBeNull();
      expect(marked('board-node')).toEqual([]);

      const last = layoutSpy.runs[layoutSpy.runs.length - 1];
      const placed = last.result;
      // Laid out from the picture before, as an added edge is: every node
      // stays in its row. (Middle, no longer led to, may slide along it.)
      expect(last.previous?.nodes).toEqual(placedBefore.nodes);
      for (const [id, rect] of placedBefore.nodes) {
        expect(placed.nodes.get(id)?.y, id).toBe(rect.y);
      }
      const route = placed.edges.get('e0') ?? [];
      const start = placed.nodes.get('n0');
      const end = placed.nodes.get('n2');
      expect(start).toBeDefined();
      expect(end).toBeDefined();
      const touches = (point: { x: number; y: number }, rect: typeof start) =>
        rect !== undefined &&
        point.x >= rect.x - 0.5 &&
        point.x <= rect.x + rect.width + 0.5 &&
        point.y >= rect.y - 0.5 &&
        point.y <= rect.y + rect.height + 0.5;
      expect(touches(route[0], start)).toBe(true);
      expect(touches(route[route.length - 1], end)).toBe(true);
    });

    it('restarts the mark of what a second change touched only', async () => {
      setBoards([
        { path: 'flow.board.json', board: board('b-1', 'Flow', ['Start', 'Middle', 'End']) },
      ]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();

      const first = board('b-1', 'Flow', ['Start', 'Mid', 'End']);
      setBoards([{ path: 'flow.board.json', board: first }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(first));
      await waitFor(() => expect(node('Mid')).toHaveAttribute('data-changed', 'true'));
      await act(() => vi.advanceTimersByTimeAsync(MARK_MS - 1_000));

      // While Mid is still marked, a second change renames End only.
      const second = board('b-1', 'Flow', ['Start', 'Mid', 'Finish']);
      setBoards([{ path: 'flow.board.json', board: second }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(second));
      await waitFor(() => expect(node('Finish')).toHaveAttribute('data-changed', 'true'));
      expect(node('Mid')).toHaveAttribute('data-changed', 'true');

      // Mid's mark runs out on its own time; Finish's started anew.
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(node('Mid')).not.toHaveAttribute('data-changed');
      expect(node('Finish')).toHaveAttribute('data-changed', 'true');

      await act(() => vi.advanceTimersByTimeAsync(MARK_MS));
      expect(marked('board-node')).toEqual([]);
    });
  });

  describe('removal in place', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The React Flow node an element of a node's drawing belongs to. */
    const flowNode = (element: HTMLElement) =>
      element.closest<HTMLElement>('.react-flow__node') as HTMLElement;
    /** Where a node's drawing was placed, from its React Flow node's transform. */
    const placedAt = (element: HTMLElement) => {
      const transform = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)/.exec(
        flowNode(element).style.transform,
      );
      expect(transform).not.toBeNull();
      const [, x, y] = transform as RegExpExecArray;
      return { x: parseFloat(x), y: parseFloat(y) };
    };
    const node = (label: string) => {
      const found = screen
        .getAllByTestId('board-node')
        .find((element) => element.textContent?.startsWith(label));
      expect(found, label).toBeDefined();
      return found as HTMLElement;
    };
    const expectNear = (
      actual: { x: number; y: number },
      expected: { x: number; y: number },
    ) => {
      expect(Math.abs(actual.x - expected.x)).toBeLessThan(0.5);
      expect(Math.abs(actual.y - expected.y)).toBeLessThan(0.5);
    };
    const anythingRemoving = () => document.querySelector('.delta-board-removing');

    /** Watch the board view's classes from now on: whether it hid its arrows. */
    function watchArrows() {
      const view = screen.getByTestId('board-view');
      const classes = [view.className];
      const observer = new MutationObserver(() => classes.push(view.className));
      observer.observe(view, { attributes: true, attributeFilter: ['class'] });
      return {
        hidden: () => classes.some((name) => name.includes('delta-board--moving')),
        stop: () => observer.disconnect(),
      };
    }

    it('removes nothing in place on the first board shown, nor on a board switch', async () => {
      setBoards([
        { path: 'a.board.json', board: board('b-a', 'Orders', ['Cart', 'Pay']) },
        { path: 'b.board.json', board: board('b-b', 'Billing', ['Invoice']) },
      ]);
      renderPane();
      expect(await screen.findByText('Cart')).toBeInTheDocument();
      expect(anythingRemoving()).toBeNull();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

      await user.selectOptions(screen.getByTestId('board-picker'), 'b.board.json');
      expect(await screen.findByText('Invoice')).toBeInTheDocument();
      expect(screen.queryByText('Cart')).toBeNull();
      expect(anythingRemoving()).toBeNull();

      await user.selectOptions(screen.getByTestId('board-picker'), 'a.board.json');
      expect(await screen.findByText('Cart')).toBeInTheDocument();
      expect(screen.queryByText('Invoice')).toBeNull();
      expect(anythingRemoving()).toBeNull();
    });

    it('shows a removed node and its edges where they were, moving nothing, then closes up', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();
      const startAt = placedAt(node('Start'));
      const middleAt = placedAt(node('Middle'));
      const endAt = placedAt(node('End'));
      const arrows = watchArrows();

      // Middle (n1) goes, and with it e0 (Start > Middle) and e1 (Middle > End).
      const after: Board = { ...before, nodes: [before.nodes[0], before.nodes[2]], edges: [] };
      setBoards([{ path: 'flow.board.json', board: after }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(after));

      const removing = await screen.findByTestId('board-node-removing');
      expect(removing).toHaveTextContent('Middle');
      expectNear(placedAt(removing), middleAt);
      expectNear(placedAt(node('Start')), startAt);
      expectNear(placedAt(node('End')), endAt);
      expect(arrows.hidden()).toBe(false);
      // Not a board node: no test id or role of one, nothing for assistive
      // technology, and no pointer.
      expect(screen.getAllByTestId('board-node')).toHaveLength(2);
      expect(flowNode(removing)).toHaveClass('delta-board-removing');
      expect(flowNode(removing)).not.toHaveAttribute('role', 'group');
      expect(flowNode(node('Start'))).toHaveAttribute('role', 'group');
      expect(isInaccessible(removing)).toBe(true);
      expect(flowNode(removing)).toHaveStyle({ pointerEvents: 'none' });
      for (const id of ['e0', 'e1']) {
        const edge = screen.getByTestId(`rf__edge-${id}`);
        expect(edge).toHaveClass('delta-board-removing');
        expect(edge.querySelector('.react-flow__edge-interaction')).toBeNull();
        expect(isInaccessible(edge)).toBe(true);
      }
      const label = screen.getByText('leads to').closest<HTMLElement>('.delta-board-edge-label');
      expect(label).toHaveAttribute('data-testid', 'board-edge-label-removing');
      expect(label).toHaveClass('delta-board-removing');
      expect(isInaccessible(label as HTMLElement)).toBe(true);

      await act(() => vi.advanceTimersByTimeAsync(REMOVAL_MS));

      await waitFor(() => expect(screen.queryByText('Middle')).toBeNull());
      expect(anythingRemoving()).toBeNull();
      expect(screen.queryByTestId('rf__edge-e0')).toBeNull();
      expect(screen.queryByTestId('rf__edge-e1')).toBeNull();
      expect([...(layoutSpy.runs.at(-1)?.result.nodes.keys() ?? [])].sort()).toEqual([
        'n0',
        'n2',
      ]);
      arrows.stop();
      // Nor does the layout kept for a reload keep it.
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      await waitFor(() =>
        expect(Object.keys(layoutSaves.at(-1)?.layout.nodes ?? {}).sort()).toEqual([
          'n0',
          'n2',
        ]),
      );
    });

    it('keeps an earlier removal on its own time when a further version removes more', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();

      // First the edge Middle > End (e1) goes.
      const first: Board = { ...before, edges: [before.edges[0]] };
      setBoards([{ path: 'flow.board.json', board: first }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(first));
      await waitFor(() =>
        expect(screen.getByTestId('rf__edge-e1')).toHaveClass('delta-board-removing'),
      );
      await act(() => vi.advanceTimersByTimeAsync(1_000));

      // Then End (n2) goes.
      const second: Board = { ...first, nodes: before.nodes.slice(0, 2) };
      setBoards([{ path: 'flow.board.json', board: second }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(second));
      expect(await screen.findByTestId('board-node-removing')).toHaveTextContent('End');

      // The edge goes on its own time; End stays for its own.
      await act(() => vi.advanceTimersByTimeAsync(REMOVAL_MS - 1_000 + 300));
      await waitFor(() => expect(screen.queryByTestId('rf__edge-e1')).toBeNull());
      expect(screen.getByTestId('board-node-removing')).toHaveTextContent('End');

      await act(() => vi.advanceTimersByTimeAsync(1_500));
      await waitFor(() => expect(screen.queryByText('End')).toBeNull());
      expect(anythingRemoving()).toBeNull();
    });

    it('draws a node that comes back while it is being removed as a live node', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();

      const after: Board = { ...before, nodes: [before.nodes[0], before.nodes[2]], edges: [] };
      setBoards([{ path: 'flow.board.json', board: after }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(after));
      expect(await screen.findByTestId('board-node-removing')).toHaveTextContent('Middle');

      const back: Board = { ...before, title: 'Flow again' };
      setBoards([{ path: 'flow.board.json', board: back }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(back));

      await waitFor(() => expect(screen.queryByTestId('board-node-removing')).toBeNull());
      expect(node('Middle')).toBeInTheDocument();
      expect(anythingRemoving()).toBeNull();

      await act(() => vi.advanceTimersByTimeAsync(REMOVAL_MS + 500));
      expect(screen.getAllByTestId('board-node')).toHaveLength(3);
      expect(node('Middle')).toBeInTheDocument();
    });

    it('keeps the arrows in view when no node moves, and hides them while nodes move', async () => {
      const before = board('b-1', 'Flow', ['Start', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: before }]);
      const queryClient = renderPane();
      expect(await screen.findByText('Middle')).toBeInTheDocument();

      // A rename to a label of the same width moves nothing.
      let arrows = watchArrows();
      const renamed = board('b-1', 'Flow', ['Begin', 'Middle', 'End']);
      setBoards([{ path: 'flow.board.json', board: renamed }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(renamed));
      expect(await screen.findByText('Begin')).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(arrows.hidden()).toBe(false);
      arrows.stop();

      // A longer label widens its node.
      arrows = watchArrows();
      const widened = board('b-1', 'Flow', ['Begin', 'Middle and a good deal more', 'End']);
      setBoards([{ path: 'flow.board.json', board: widened }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(widened));
      expect(await screen.findByText('Middle and a good deal more')).toBeInTheDocument();
      await waitFor(() => expect(arrows.hidden()).toBe(true));
      arrows.stop();
    });
  });

  it('closes from its header', async () => {
    setBoards([]);
    renderPane();

    await userEvent.click(await screen.findByRole('button', { name: 'Close board' }));

    expect(useNavStore.getState().boardOpenBySession[SESSION_ID]).toBe(false);
  });
});

describe('BoardPane kept layouts', () => {
  const client = new ApiClient({ baseUrl: 'http://localhost' });

  /** The pane's first layout run of `subject`, shown alone, then unmounted. */
  async function firstRun(subject: Board): Promise<BoardLayout> {
    setBoards([{ path: 'flow.board.json', board: subject }]);
    renderPane();
    await waitFor(() => expect(layoutSpy.runs).toHaveLength(1));
    const [{ result }] = layoutSpy.runs;
    cleanup();
    // As a reload would: the page's memory and its waiting save are gone.
    forgetBoardLayouts();
    layoutSpy.runs.length = 0;
    layoutSpy.calls = 0;
    return result;
  }

  /** `placed` with every node moved by (dx, dy). */
  function shifted(placed: BoardLayout, dx: number, dy: number): BoardLayout {
    return {
      nodes: new Map(
        [...placed.nodes].map(([id, rect]) => [
          id,
          { ...rect, x: rect.x + dx, y: rect.y + dy },
        ]),
      ),
      edges: new Map(),
    };
  }

  function expectSamePositions(actual: BoardLayout, expected: BoardLayout) {
    expect([...actual.nodes.keys()].sort()).toEqual([...expected.nodes.keys()].sort());
    for (const [id, rect] of expected.nodes) {
      const got = actual.nodes.get(id);
      expect(got?.x, id).toBeCloseTo(rect.x, 0);
      expect(got?.y, id).toBeCloseTo(rect.y, 0);
    }
  }

  /** Wait past the save debounce, so a save that was coming has come. */
  const pastTheDebounce = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 1_300)));

  it('starts from the kept layout after a reload, moving no node, and saves nothing', async () => {
    const subject = board('b-kept', 'Flow', ['Start', 'Middle', 'End']);
    const fresh = await firstRun(subject);
    // Kept somewhere else than a fresh layout would put it, so using it shows.
    const kept = shifted(fresh, 40, 24);
    await client.saveBoardLayout('b-kept', {
      engine: LAYOUT_ENGINE,
      layout: { nodes: keptLayout(kept).nodes },
    });
    layoutSaves.length = 0;

    setBoards([{ path: 'flow.board.json', board: subject }]);
    renderPane();

    expect(await screen.findByText('Middle')).toBeInTheDocument();
    await waitFor(() => expect(layoutSpy.runs).toHaveLength(1));
    const [{ previous, result }] = layoutSpy.runs;
    expect(previous).not.toBeNull();
    expectSamePositions(result, kept);
    await pastTheDebounce();
    expect(layoutSaves).toEqual([]);
  });

  it.each([
    ['no layout is kept', 'b-none', () => {}],
    [
      'the kept layout is another engine’s',
      'b-other',
      () => client.saveBoardLayout('b-other', { engine: 'other/1', layout: { nodes: {} } }),
    ],
    [
      'the kept layout is malformed',
      'b-malformed',
      () =>
        client.saveBoardLayout('b-malformed', {
          engine: LAYOUT_ENGINE,
          layout: { nodes: { n0: 'here' } },
        }),
    ],
    [
      'the request fails',
      'b-failing',
      () =>
        server.use(
          http.get('*/api/boards/b-failing/layout', () =>
            HttpResponse.json({ error: 'boom' }, { status: 500 }),
          ),
        ),
    ],
  ])('lays out from scratch without an error when %s', async (_, id, arrange) => {
    await arrange();
    setBoards([{ path: 'flow.board.json', board: board(id, 'Flow', ['Start', 'End']) }]);
    renderPane();

    expect(await screen.findByText('Start')).toBeInTheDocument();
    await waitFor(() => expect(layoutSpy.runs).toHaveLength(1));
    expect(layoutSpy.runs[0].previous).toBeNull();
    expect(screen.queryByTestId('board-error')).not.toBeInTheDocument();
  });

  it('lays out from scratch when the kept layout is slow, and drops the late answer', async () => {
    const subject = board('b-slow', 'Flow', ['Start', 'End']);
    const fresh = await firstRun(subject);
    server.use(
      http.get('*/api/boards/b-slow/layout', async () => {
        await delay(800);
        return HttpResponse.json({
          engine: LAYOUT_ENGINE,
          layout: { nodes: keptLayout(shifted(fresh, 40, 24)).nodes },
          updated_at: '2026-01-01T00:00:00Z',
        });
      }),
    );

    setBoards([{ path: 'flow.board.json', board: subject }]);
    renderPane();

    expect(await screen.findByText('Start')).toBeInTheDocument();
    await waitFor(() => expect(layoutSpy.runs).toHaveLength(1));
    expect(layoutSpy.runs[0].previous).toBeNull();
    expectSamePositions(layoutSpy.runs[0].result, fresh);
    // The answer arrives after the board is drawn, and changes nothing.
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
    expect(layoutSpy.calls).toBe(1);
    expect(screen.queryByTestId('board-error')).not.toBeInTheDocument();
  });

  it('saves a changed layout once after a burst of updates', async () => {
    setBoards([
      { path: 'flow.board.json', board: board('b-burst', 'Flow', ['Start', 'End']) },
    ]);
    const queryClient = renderPane();
    expect(await screen.findByText('Start')).toBeInTheDocument();

    for (const labels of [
      ['Start', 'End', 'One'],
      ['Start', 'End', 'One', 'Two'],
      ['Start', 'End', 'One', 'Two', 'Three'],
    ]) {
      const next = board('b-burst', 'Flow', labels);
      setBoards([{ path: 'flow.board.json', board: next }]);
      deliverBoardChanged(queryClient, 'flow.board.json', mockBoardRevision(next));
      expect(await screen.findByText(labels[labels.length - 1])).toBeInTheDocument();
    }
    expect(layoutSaves).toEqual([]);

    await waitFor(() => expect(layoutSaves).toHaveLength(1), { timeout: 3_000 });
    await pastTheDebounce();
    expect(layoutSaves).toHaveLength(1);
    const last = layoutSpy.runs[layoutSpy.runs.length - 1].result;
    expect(layoutSaves[0]).toEqual({
      engine: LAYOUT_ENGINE,
      layout: JSON.parse(JSON.stringify(keptLayout(last))) as unknown,
    });
  });
});
