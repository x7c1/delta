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
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { BoardOp, BoardOpsRequest } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import { board, deliverBoardChanged, renderPane, stubBoardBrowser } from './BoardPane.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { MARK_MS } from './useChangeMarks';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Editing a board's nodes in the pane, against the mock backend: selecting,
 * adding, renaming, annotating and removing nodes, the batch each confirmed
 * edit posts, the keys and where they act, and which versions are marked.
 */

const PATH = 'flow.board.json';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The batches the pane posted, in order. */
const posted: BoardOp[][] = [];

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/board/ops')) {
      void request
        .clone()
        .json()
        .then((body) => posted.push((body as BoardOpsRequest).ops));
    }
  });
  stubBoardBrowser();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  forgetBoardLayouts();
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

/** Show a board of `labels` (see `board`) and wait for it to be drawn. */
async function showBoard(labels: string[]) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: board('b-1', 'Flow', labels) }]);
  const queryClient = renderPane();
  await screen.findByText(labels[0]);
  return queryClient;
}

/** The drawn node whose label is `label`. */
function node(label: string): HTMLElement {
  const found = screen
    .getAllByTestId('board-node')
    .find((element) => element.textContent?.startsWith(label));
  expect(found, label).toBeDefined();
  return found as HTMLElement;
}

/** React Flow's wrapper of a drawn node: what takes its clicks. */
function flowNode(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>('.react-flow__node') as HTMLElement;
}

/** The drawing's empty space. */
function emptySpace(): HTMLElement {
  return document.querySelector<HTMLElement>('.react-flow__pane') as HTMLElement;
}

/*
 * Clicks on the drawing are fired rather than typed through `userEvent`: its
 * `mousedown` reaches d3-zoom, which cannot handle the event jsdom builds
 * (no `view`). A pointer press comes first, as in a browser, so the drawing
 * takes the focus.
 */

/** Click `element` in the drawing. */
function click(element: HTMLElement) {
  fireEvent.pointerDown(element);
  fireEvent.click(element);
}

/** Double-click `element` in the drawing. */
function doubleClick(element: HTMLElement) {
  click(element);
  fireEvent.doubleClick(element);
}

/** Let the pane settle, so that a post it would make has been made. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
}

describe('BoardPane editing', () => {
  it('selects a clicked node and shows its toolbar; empty space and Escape clear it', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();

    click(flowNode(node('Start')));

    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    const toolbar = screen.getByTestId('board-node-toolbar');
    expect(
      within(toolbar)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Add after', 'Rename', 'Note', 'Remove']);
    // Clicking the drawing gave it the focus its keys need.
    expect(screen.getByTestId('board-view')).toHaveFocus();

    // The invisible node spanning the drawing lets the pointer through.
    const bounds = document.querySelector<HTMLElement>('.react-flow__node.delta-board-bounds');
    expect(bounds).toHaveStyle({ pointerEvents: 'none' });
    click(emptySpace());

    expect(node('Start')).not.toHaveAttribute('data-selected');
    expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();

    click(flowNode(node('End')));
    expect(node('End')).toHaveAttribute('data-selected', 'true');
    await user.keyboard('{Escape}');

    expect(node('End')).not.toHaveAttribute('data-selected');
    expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();
  });

  describe('adding', () => {
    it('adds a node after the selected one: a draft until its name is confirmed', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      click(flowNode(node('Start')));

      await user.click(screen.getByRole('button', { name: 'Add after' }));

      const input = await screen.findByTestId('board-label-input');
      const draft = input.closest('[data-testid="board-node"]');
      expect(draft).toHaveAttribute('data-draft', 'true');
      expect(input).toHaveFocus();
      expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();
      await settle();
      expect(posted).toEqual([]);

      await user.keyboard('Cache{Enter}');

      await waitFor(() => expect(posted).toHaveLength(1));
      const [add, edge] = posted[0];
      expect(add).toMatchObject({ op: 'add-node', label: 'Cache' });
      expect(add.op === 'add-node' && add.id).toMatch(/^n-[0-9a-f]{8}$/);
      expect(edge).toEqual({
        op: 'add-edge',
        from: 'n0',
        to: add.op === 'add-node' ? add.id : undefined,
      });
      expect(posted[0]).toHaveLength(2);
      await waitFor(() => expect(node('Cache')).not.toHaveAttribute('data-draft'));
      expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();
    });

    it('drops the draft, posting nothing, on Escape or an empty name', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      click(flowNode(node('Start')));

      await user.click(screen.getByRole('button', { name: 'Add after' }));
      await screen.findByTestId('board-label-input');
      await user.keyboard('Cache{Escape}');

      await waitFor(() =>
        expect(document.querySelector('[data-draft="true"]')).not.toBeInTheDocument(),
      );
      // The selection goes back to the node the draft was added after.
      expect(node('Start')).toHaveAttribute('data-selected', 'true');

      await user.click(screen.getByRole('button', { name: 'Add after' }));
      await screen.findByTestId('board-label-input');
      await user.keyboard('   {Enter}');

      await waitFor(() =>
        expect(document.querySelector('[data-draft="true"]')).not.toBeInTheDocument(),
      );
      await settle();
      expect(posted).toEqual([]);
      expect(screen.getAllByTestId('board-node')).toHaveLength(2);
    });

    it('leaves the name to an IME composition’s Enter', async () => {
      await showBoard(['Start']);
      const user = userEvent.setup();
      await user.click(screen.getByTestId('board-add-node'));
      const input = await screen.findByTestId('board-label-input');

      fireEvent.change(input, { target: { value: 'キャッシュ' } });
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      await settle();

      expect(posted).toEqual([]);
      expect(input).toBeInTheDocument();
    });

    it('adds an unconnected node from the header button', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      await user.click(screen.getByTestId('board-add-node'));
      await screen.findByTestId('board-label-input');
      await user.keyboard('Loose{Enter}');

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual([
        { op: 'add-node', id: expect.stringMatching(/^n-/) as string, label: 'Loose' },
      ]);
      expect(await screen.findByText('Loose')).toBeInTheDocument();
    });

    it('adds an unconnected node on a double-click on empty space', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      doubleClick(emptySpace());
      await screen.findByTestId('board-label-input');
      await user.keyboard('Loose{Enter}');

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual([
        { op: 'add-node', id: expect.stringMatching(/^n-/) as string, label: 'Loose' },
      ]);
    });
  });

  describe('renaming', () => {
    it('renames by a double-click, in an input inside the node', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      doubleClick(flowNode(node('End')));

      const input = await screen.findByTestId('board-label-input');
      const box = input.closest('[data-testid="board-node"]');
      expect(box).not.toBeNull();
      expect(flowNode(box as HTMLElement)).toHaveAttribute('data-id', 'n1');
      expect(input).toHaveValue('End');
      await user.clear(input);
      await user.keyboard('Finish{Enter}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-node', id: 'n1', label: 'Finish' }]]));
      expect(await screen.findByText('Finish')).toBeInTheDocument();
    });

    it('renames by Enter on the selected node', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      click(flowNode(node('Start')));

      await user.keyboard('{Enter}');
      const input = await screen.findByTestId('board-label-input');
      await user.clear(input);
      await user.keyboard('Begin{Enter}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-node', id: 'n0', label: 'Begin' }]]));
    });

    it('posts nothing on Escape or an unchanged name', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      doubleClick(flowNode(node('End')));
      const input = await screen.findByTestId('board-label-input');
      await user.clear(input);
      await user.keyboard('Finish{Escape}');
      expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();
      expect(node('End')).toBeInTheDocument();

      doubleClick(flowNode(node('End')));
      await screen.findByTestId('board-label-input');
      await user.keyboard('{Enter}');

      await settle();
      expect(posted).toEqual([]);
    });
  });

  describe('notes', () => {
    async function openNote(label: string) {
      const user = userEvent.setup();
      click(flowNode(node(label)));
      await user.click(screen.getByRole('button', { name: 'Note' }));
      const input = await screen.findByTestId('board-note-input');
      await user.clear(input);
      return { user, input };
    }

    it('sets the note with Ctrl+Enter', async () => {
      await showBoard(['Start', 'End']);
      const { user } = await openNote('End');

      await user.keyboard('the last step{Control>}{Enter}{/Control}');

      await waitFor(() =>
        expect(posted).toEqual([[{ op: 'set-node', id: 'n1', note: 'the last step' }]]),
      );
      expect(await screen.findByText('the last step')).toBeInTheDocument();
    });

    it('clears the note when it is left empty', async () => {
      await showBoard(['Start', 'End']);
      const { user } = await openNote('Start');

      await user.keyboard('{Control>}{Enter}{/Control}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-node', id: 'n0', note: null }]]));
    });

    it('cancels with Escape', async () => {
      await showBoard(['Start', 'End']);
      const { user } = await openNote('Start');

      await user.keyboard('something else{Escape}');

      expect(screen.queryByTestId('board-note-input')).not.toBeInTheDocument();
      await settle();
      expect(posted).toEqual([]);
      expect(screen.getByText('about Start')).toBeInTheDocument();
    });
  });

  describe('removing', () => {
    it('removes the selected node on Delete', async () => {
      await showBoard(['Start', 'Middle', 'End']);
      const user = userEvent.setup();
      click(flowNode(node('Middle')));

      await user.keyboard('{Delete}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'remove-node', id: 'n1' }]]));
      await waitFor(() => expect(screen.getByTestId('board-node-removing')).toHaveTextContent('Middle'));
    });

    it('acts on no key typed into an input outside the pane', async () => {
      await showBoard(['Start', 'End']);
      const outside = document.createElement('input');
      document.body.appendChild(outside);
      const user = userEvent.setup();
      try {
        click(flowNode(node('Start')));

        await user.click(outside);
        await user.keyboard('ab{Backspace}{Delete}{Enter}');

        await settle();
        expect(posted).toEqual([]);
        expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();
      } finally {
        outside.remove();
      }
    });
  });

  describe('marks and refusals', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('marks an agent’s change but not the version answered for the pane’s own', async () => {
      const queryClient = await showBoard(['Start', 'End']);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });

      doubleClick(flowNode(node('End')));
      const input = await screen.findByTestId('board-label-input');
      await user.clear(input);
      await user.keyboard('Finish{Enter}');
      expect(await screen.findByText('Finish')).toBeInTheDocument();
      // The event the write caused, as `/ws` delivers it after the answer.
      const written = board('b-1', 'Flow', ['Start', 'Finish']);
      deliverBoardChanged(queryClient, PATH, mockBoardRevision(written), 'person');
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(node('Finish')).not.toHaveAttribute('data-changed');

      const byAgent = board('b-1', 'Flow', ['Begin', 'Finish']);
      mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: byAgent }]);
      deliverBoardChanged(queryClient, PATH, mockBoardRevision(byAgent));

      await waitFor(() => expect(node('Begin')).toHaveAttribute('data-changed', 'true'));
      expect(node('Finish')).not.toHaveAttribute('data-changed');
      await act(() => vi.advanceTimersByTimeAsync(MARK_MS));
      expect(node('Begin')).not.toHaveAttribute('data-changed');
    });

    it('says why a batch was refused and keeps the board as the server has it', async () => {
      await showBoard(['Start', 'End']);
      server.use(
        http.post('*/api/sessions/:id/board/ops', () =>
          HttpResponse.json(
            {
              error: 'operation 0: no node "n1"',
              code: 'board_ops_refused',
              kind: 'unknown_node',
              index: 0,
            },
            { status: 422 },
          ),
        ),
      );
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });

      doubleClick(flowNode(node('End')));
      const input = await screen.findByTestId('board-label-input');
      await user.clear(input);
      await user.keyboard('Finish{Enter}');

      const message = await screen.findByTestId('board-edit-error');
      expect(message).toHaveTextContent('Could not change the board');
      expect(message).toHaveTextContent('no node "n1"');
      expect(node('End')).toBeInTheDocument();
      expect(screen.queryByText('Finish')).not.toBeInTheDocument();

      await user.click(within(message).getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByTestId('board-edit-error')).not.toBeInTheDocument();
    });
  });
});
