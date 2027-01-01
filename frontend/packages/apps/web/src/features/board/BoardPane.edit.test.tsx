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
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  deliverBoardChanged,
  doubleClick,
  drawingReady,
  emptySpace,
  flowNode,
  node,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  toolbarButtonNames,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetKeptViews } from './keptViews';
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

/** The add-node tool's name: its tooltip and accessible name. */
const ADD_NODE = 'Add a node (or double-click empty space)';

/** The add-node button of the drawing's tool column. */
function addNodeTool(): HTMLElement {
  return within(screen.getByTestId('board-tools')).getByRole('button', { name: ADD_NODE });
}

/** Show a board of `labels` (see `board`) and wait for it to be drawn. */
async function showBoard(labels: string[]) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: board('b-1', 'Flow', labels) }]);
  const queryClient = renderPane();
  await screen.findByText(labels[0]);
  await drawingReady();
  return queryClient;
}

describe('BoardPane editing', () => {
  it('selects a clicked node and shows its toolbar; empty space and Escape clear it', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();

    click(flowNode(node('Start')));

    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    const toolbar = screen.getByTestId('board-node-toolbar');
    expect(toolbarButtonNames(toolbar)).toEqual(['Add after', 'Note', 'Discussions', 'Remove']);
    expect(within(toolbar).queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    // Every action is an icon, named by its label and tooltip.
    for (const name of ['Add after', 'Note', 'Discussions', 'Remove']) {
      const button = within(toolbar).getByRole('button', { name });
      expect(button).toHaveAttribute('title', name);
      expect(button).toHaveTextContent(/^$/);
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(within(toolbar).getByRole('button', { name: 'Remove' })).toHaveClass('text-danger');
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

      // Laid out afresh without the draft, Start can move back, and the
      // toolbar waits for it to settle.
      await user.click(await screen.findByRole('button', { name: 'Add after' }));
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
      await user.click(addNodeTool());
      const input = await screen.findByTestId('board-label-input');

      fireEvent.change(input, { target: { value: 'キャッシュ' } });
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      await settle();

      expect(posted).toEqual([]);
      expect(input).toBeInTheDocument();
    });

    it('adds an unconnected node from the drawing’s tool column, not the header', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      // The header holds the board tabs and the close button only.
      const header = screen.getByRole('button', { name: 'Close board' }).parentElement as HTMLElement;
      expect(header).toContainElement(screen.getByRole('tablist'));
      expect(within(header).queryByRole('button', { name: /add/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add node' })).not.toBeInTheDocument();

      const tools = screen.getByTestId('board-tools');
      expect(tools).toHaveAttribute('role', 'toolbar');
      expect(screen.getByTestId('board-view')).toContainElement(tools);
      const add = within(tools).getByRole('button', { name: ADD_NODE });
      expect(add).toHaveAttribute('title', ADD_NODE);
      expect(add.querySelector('svg[data-icon="add-node"][aria-hidden="true"]')).not.toBeNull();
      // The editing tool is kept apart from React Flow's view controls.
      expect(add.closest('.react-flow__controls')).toBeNull();
      expect(document.querySelector('.react-flow__controls')).not.toContainElement(add);

      await user.click(add);
      await screen.findByTestId('board-label-input');
      await user.keyboard('Loose{Enter}');

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual([
        { op: 'add-node', id: expect.stringMatching(/^n-/) as string, label: 'Loose' },
      ]);
      expect(await screen.findByText('Loose')).toBeInTheDocument();
    });

    it('shows the tool column on an editable board with no nodes, and adds its first', async () => {
      mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: board('b-1', 'Flow', []) }]);
      renderPane();
      await drawingReady();
      const user = userEvent.setup();
      expect(screen.queryAllByTestId('board-node')).toHaveLength(0);

      await user.click(addNodeTool());
      await screen.findByTestId('board-label-input');
      await user.keyboard('First{Enter}');

      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toEqual([
        { op: 'add-node', id: expect.stringMatching(/^n-/) as string, label: 'First' },
      ]);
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

  it('marks the node under the pointer and the edges joined to it, by direction', async () => {
    await showBoard(['Start', 'Middle', 'End']);
    const arrow = (id: string) =>
      document.querySelector(`[data-testid="board-edge-arrow"][data-edge="${id}"]`);

    fireEvent.mouseEnter(flowNode(node('Middle')));

    expect(node('Middle')).toHaveClass('delta-board-node-hovered');
    expect(arrow('e0')).toHaveAttribute('data-joined', 'in');
    expect(arrow('e1')).toHaveAttribute('data-joined', 'out');

    fireEvent.mouseLeave(flowNode(node('Middle')));

    expect(node('Middle')).not.toHaveClass('delta-board-node-hovered');
    expect(arrow('e0')).not.toHaveAttribute('data-joined');
    expect(arrow('e1')).not.toHaveAttribute('data-joined');
  });

  it('keeps the edges joined to the selected node marked, beside those of the one under the pointer', async () => {
    await showBoard(['Start', 'Middle', 'End', 'After']);
    const joined = () =>
      ['e0', 'e1', 'e2'].map((id) =>
        document
          .querySelector(`[data-testid="board-edge-arrow"][data-edge="${id}"]`)
          ?.getAttribute('data-joined'),
      );

    fireEvent.mouseEnter(flowNode(node('Middle')));
    click(flowNode(node('Middle')));
    fireEvent.mouseLeave(flowNode(node('Middle')));
    expect(joined()).toEqual(['in', 'out', null]);

    // The edge between the two is marked as the node under the pointer has it.
    fireEvent.mouseEnter(flowNode(node('End')));
    expect(joined()).toEqual(['in', 'in', 'out']);
    fireEvent.mouseLeave(flowNode(node('End')));
    expect(joined()).toEqual(['in', 'out', null]);

    click(emptySpace());
    expect(joined()).toEqual([null, null, null]);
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

    it('opens in the node by a double-click on the note, and the name by one elsewhere', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      doubleClick(screen.getByText('about Start'));

      const input = await screen.findByTestId('board-note-input');
      expect(node('Start')).toContainElement(input);
      expect(input).toHaveValue('about Start');
      expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();

      await user.keyboard('{Escape}');
      doubleClick(flowNode(node('Start')));

      expect(await screen.findByTestId('board-label-input')).toHaveValue('Start');
      expect(screen.queryByTestId('board-note-input')).not.toBeInTheDocument();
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
