import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  deliverBoardChanged,
  doubleClick,
  drawingReady,
  drawingsTimeout,
  flowNode,
  node,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  warmUpPane,
} from './BoardPane.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Undoing and redoing the person's own board edits in the pane, against the
 * mock backend: the batch each key posts, an undo waiting for an edit still in
 * flight, a new edit clearing redo, a refused undo, and what is never undone
 * (keys typed elsewhere, the agent's changes).
 */

const PATH = 'flow.board.json';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The batches the pane posted, in order. */
const posted = recordBoardOps(server);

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
  await drawingReady();
  return queryClient;
}

const UNDO = '{Control>}z{/Control}';
const REDO = '{Control>}{Shift>}z{/Shift}{/Control}';
const REDO_Y = '{Control>}y{/Control}';

type User = ReturnType<typeof userEvent.setup>;

/**
 * Rename the node labelled `from` to `to`, wait for the answer, and select
 * the node, so the drawing has the focus.
 */
async function rename(user: User, from: string, to: string) {
  doubleClick(flowNode(node(from)));
  const input = await screen.findByTestId('board-label-input');
  await user.clear(input);
  await user.keyboard(`${to}{Enter}`);
  expect(await screen.findByText(to)).toBeInTheDocument();
  click(flowNode(node(to)));
}

/** The labels of the edges drawn, and not being removed. */
function edgeLabels(): string[] {
  return screen.queryAllByTestId('board-edge-label').map((label) => label.textContent ?? '');
}

/** Press `keys` on the drawing, and wait until the pane posted `count` batches. */
async function press(user: User, keys: string, count: number) {
  await user.keyboard(keys);
  await waitFor(() => expect(posted).toHaveLength(count));
}

// The most any test here waits for is six drawings: the board, then the one
// after each of a rename and four presses of undo or redo.
describe('BoardPane undo and redo', drawingsTimeout(6), () => {
  it('undoes the last edit with Ctrl+Z and redoes it with Ctrl+Shift+Z and Ctrl+Y', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');

    await press(user, UNDO, 2);
    expect(posted[1]).toEqual([{ op: 'set-node', id: 'n1', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();

    await press(user, REDO, 3);
    expect(posted[2]).toEqual([{ op: 'set-node', id: 'n1', label: 'Finish' }]);
    expect(await screen.findByText('Finish')).toBeInTheDocument();

    await press(user, UNDO, 4);
    await press(user, REDO_Y, 5);
    expect(posted[4]).toEqual([{ op: 'set-node', id: 'n1', label: 'Finish' }]);

    // Nothing is left to redo.
    await user.keyboard(REDO_Y);
    await settle();
    expect(posted).toHaveLength(5);
  });

  it('undoes and redoes on the keys in Z’s and Y’s places under a layout without a Latin Z or Y', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');
    const drawing = screen.getByTestId('board-view');

    // Russian ЙЦУКЕН: the keys in QWERTY's Z and Y places type я and н.
    fireEvent.keyDown(drawing, { key: 'я', code: 'KeyZ', ctrlKey: true });
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toEqual([{ op: 'set-node', id: 'n1', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();

    fireEvent.keyDown(drawing, { key: 'н', code: 'KeyY', ctrlKey: true });
    await waitFor(() => expect(posted).toHaveLength(3));
    expect(posted[2]).toEqual([{ op: 'set-node', id: 'n1', label: 'Finish' }]);
    expect(await screen.findByText('Finish')).toBeInTheDocument();
  });

  it('brings a removed node back with its note and edges, and removes it again on redo', async () => {
    await showBoard(['Start', 'Middle', 'End']);
    const user = userEvent.setup();
    click(flowNode(node('Middle')));
    await press(user, '{Delete}', 1);
    await waitFor(() => expect(edgeLabels()).toEqual([]));

    await press(user, UNDO, 2);
    expect(posted[1]).toEqual([
      { op: 'add-node', id: 'n1', label: 'Middle' },
      { op: 'add-edge', id: 'e0', from: 'n0', to: 'n1', label: 'leads to' },
      { op: 'add-edge', id: 'e1', from: 'n1', to: 'n2' },
    ]);
    await waitFor(() => expect(edgeLabels()).toEqual(['leads to']));
    expect(node('Middle')).not.toHaveClass('delta-board-removing');

    await press(user, REDO, 3);
    expect(posted[2]).toEqual([{ op: 'remove-node', id: 'n1' }]);

    // The edges came back under their old ids: undoing the removal again
    // restores them under those ids once more.
    await press(user, UNDO, 4);
    expect(posted[3]).toEqual(posted[1]);
  });

  it('undoes an edge removal under the edge’s old id, and removes it again on redo', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    click(document.querySelector('[data-testid="board-edge-label"]') as Element);
    await press(user, '{Delete}', 1);
    expect(posted[0]).toEqual([{ op: 'remove-edge', id: 'e0' }]);

    await press(user, UNDO, 2);
    expect(posted[1]).toEqual([
      { op: 'add-edge', id: 'e0', from: 'n0', to: 'n1', label: 'leads to' },
    ]);
    await waitFor(() => expect(edgeLabels()).toEqual(['leads to']));

    await press(user, REDO, 3);
    expect(posted[2]).toEqual([{ op: 'remove-edge', id: 'e0' }]);
    await waitFor(() => expect(edgeLabels()).toEqual([]));
    expect(screen.queryByTestId('board-edit-error')).not.toBeInTheDocument();
  });

  it('waits for an edit still in flight before undoing it', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    // Hold the first batch until `answer`, then let the mock backend apply it.
    server.use(
      http.post('*/api/sessions/:id/board/ops', async () => {
        await answered;
      }, { once: true }),
    );

    doubleClick(flowNode(node('End')));
    const input = await screen.findByTestId('board-label-input');
    await user.clear(input);
    await user.keyboard('Finish{Enter}');
    await waitFor(() => expect(posted).toHaveLength(1));
    click(flowNode(node('Start')));
    await user.keyboard(UNDO);
    await settle();
    expect(posted).toHaveLength(1);

    answer();
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toEqual([{ op: 'set-node', id: 'n1', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();
  });

  it('clears redo on a new edit', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');
    await press(user, UNDO, 2);
    await screen.findByText('End');

    await rename(user, 'Start', 'Begin');
    await waitFor(() => expect(posted).toHaveLength(3));
    await user.keyboard(REDO);
    await user.keyboard(REDO_Y);
    await settle();

    expect(posted).toHaveLength(3);
  });

  it('says why an undo was refused and drops only that edit', async () => {
    const queryClient = await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');
    await rename(user, 'Start', 'Begin');
    await waitFor(() => expect(posted).toHaveLength(2));

    // The agent removes the node the last edit renamed.
    const byAgent: Board = {
      id: 'b-1',
      title: 'Flow',
      groups: [],
      lanes: [],
      nodes: [{ id: 'n1', label: 'Finish', note: null, lane: null, group: null }],
      edges: [],
    };
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: byAgent }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(byAgent));
    // Its edge goes with it.
    await waitFor(() => expect(edgeLabels()).toEqual([]));
    click(flowNode(node('Finish')));

    await press(user, UNDO, 3);
    expect(posted[2]).toEqual([{ op: 'set-node', id: 'n0', label: 'Start' }]);
    const message = await screen.findByTestId('board-edit-error');
    expect(message).toHaveTextContent('Could not undo');
    expect(message).toHaveTextContent('no node "n0"');

    // The edit before it is still there to undo.
    await press(user, UNDO, 4);
    expect(posted[3]).toEqual([{ op: 'set-node', id: 'n1', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();
    expect(screen.queryByTestId('board-edit-error')).not.toBeInTheDocument();
  });

  it('says why an undo was refused when the agent took the edge’s id, and drops only that edit', async () => {
    const queryClient = await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');
    click(document.querySelector('[data-testid="board-edge-label"]') as Element);
    await press(user, '{Delete}', 2);
    expect(posted[1]).toEqual([{ op: 'remove-edge', id: 'e0' }]);
    await waitFor(() => expect(edgeLabels()).toEqual([]));

    // The agent adds an edge of its own under the id the removed one had.
    const byAgent: Board = {
      id: 'b-1',
      title: 'Flow',
      groups: [],
      lanes: [],
      nodes: [
        { id: 'n0', label: 'Start', note: 'about Start', lane: null, group: null },
        { id: 'n1', label: 'Finish', note: null, lane: null, group: null },
      ],
      edges: [{ id: 'e0', from: 'n1', to: 'n0', label: 'returns' }],
    };
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: byAgent }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(byAgent));
    await waitFor(() => expect(edgeLabels()).toEqual(['returns']));
    click(flowNode(node('Finish')));

    await press(user, UNDO, 3);
    expect(posted[2]).toEqual([
      { op: 'add-edge', id: 'e0', from: 'n0', to: 'n1', label: 'leads to' },
    ]);
    const message = await screen.findByTestId('board-edit-error');
    expect(message).toHaveTextContent('Could not undo');
    expect(message).toHaveTextContent('"e0"');
    expect(edgeLabels()).toEqual(['returns']);

    // The edit before it is still there to undo.
    await press(user, UNDO, 4);
    expect(posted[3]).toEqual([{ op: 'set-node', id: 'n1', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();
    expect(screen.queryByTestId('board-edit-error')).not.toBeInTheDocument();
  });

  it('clears the history after an edit it cannot undo, rather than undoing the one before', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');

    // The agent adds an edge the pane has not read yet.
    const byAgent: Board = {
      id: 'b-1',
      title: 'Flow',
      groups: [],
      lanes: [],
      nodes: [
        { id: 'n0', label: 'Start', note: 'about Start', lane: null, group: null },
        { id: 'n1', label: 'Finish', note: null, lane: null, group: null },
      ],
      edges: [
        { id: 'e0', from: 'n0', to: 'n1', label: 'leads to' },
        { id: 'e9', from: 'n1', to: 'n0', label: 'returns' },
      ],
    };
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: byAgent }]);

    // Removing Start takes that edge too, which the pane cannot bring back.
    click(flowNode(node('Start')));
    await press(user, '{Delete}', 2);
    expect(posted[1]).toEqual([{ op: 'remove-node', id: 'n0' }]);
    await waitFor(() => expect(screen.queryByText('Start')).not.toBeInTheDocument());

    click(flowNode(node('Finish')));
    await user.keyboard(UNDO);
    await user.keyboard(REDO);
    await settle();
    expect(posted).toHaveLength(2);
    expect(screen.getByText('Finish')).toBeInTheDocument();
  });

  it('never undoes the agent’s changes', async () => {
    const queryClient = await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    const byAgent = board('b-1', 'Flow', ['Start', 'End', 'Added']);
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: byAgent }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(byAgent));
    expect(await screen.findByText('Added')).toBeInTheDocument();

    click(flowNode(node('Start')));
    await user.keyboard(UNDO);
    await settle();

    expect(posted).toEqual([]);
    expect(screen.getByText('Added')).toBeInTheDocument();
  });

  it('leaves Ctrl+Z typed in a field to the field', async () => {
    await showBoard(['Start', 'End']);
    const user = userEvent.setup();
    await rename(user, 'End', 'Finish');

    // In the pane's own label input.
    doubleClick(flowNode(node('Start')));
    await screen.findByTestId('board-label-input');
    await user.keyboard(UNDO);
    await user.keyboard('{Escape}');
    // In an input outside the pane.
    const outside = document.createElement('input');
    document.body.append(outside);
    try {
      outside.focus();
      await user.keyboard(UNDO);
      await settle();
      expect(posted).toHaveLength(1);
      expect(screen.getByText('Finish')).toBeInTheDocument();
    } finally {
      outside.remove();
    }
  });
});
