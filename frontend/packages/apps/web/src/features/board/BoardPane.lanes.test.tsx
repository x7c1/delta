import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  deliverBoardChanged,
  doubleClick,
  drawingReady,
  emptySpace,
  node,
  recordBoardOps,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptViews } from './keptViews';
import { lanedBoard } from './laneLayout.testkit';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/** A board's lanes in the pane, against the mock backend. */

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
});
afterAll(() => server.close());

beforeEach(() => {
  posted.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetKeptViews();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

async function show(board: Board) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board }]);
  const queryClient = renderPane();
  await screen.findByText(board.nodes[0].label);
  await drawingReady();
  return queryClient;
}

/**
 * The element a browser would send a click on `element` to: the drawing's empty
 * space when `element` or an ancestor takes no pointer events.
 */
function underPointer(element: HTMLElement): Element {
  for (let at: HTMLElement | null = element; at !== null; at = at.parentElement) {
    if (at.style.pointerEvents === 'none') {
      return emptySpace();
    }
  }
  return element;
}

const FLOW = lanedBoard(['Shop', 'Warehouse'], ['Shop/Order', 'Warehouse/Pack'], ['Order>Pack:go']);

describe('BoardPane with lanes', () => {
  it('draws each lane with its name, behind the nodes, in order', async () => {
    await show(FLOW);

    const lanes = screen.getAllByTestId('board-lane');
    expect(lanes.map((lane) => lane.textContent)).toEqual(['Shop', 'Warehouse']);
    for (const lane of lanes) {
      expect(screen.getByRole('group', { name: lane.textContent })).toBe(lane);
      // `.delta-board-lane` is what board.css puts behind the edges and nodes.
      expect(lane).toHaveClass('delta-board-lane');
      expect(lane.closest('.react-flow__viewport')).toBe(
        node('Order').closest('.react-flow__viewport'),
      );
    }
    // A label on a lane breaks its line with the lane's colour.
    expect(screen.getByTestId('board-edge-label')).toHaveClass('delta-board-on-lane');
  });

  it('draws no lane on a board without them', async () => {
    await show(lanedBoard([], ['Order', 'Pack'], ['Order>Pack:go']));

    expect(screen.queryByTestId('board-lane')).not.toBeInTheDocument();
    expect(screen.getByTestId('board-edge-label')).not.toHaveClass('delta-board-on-lane');
  });

  it('adds a node on a double-click on a lane, as on empty space', async () => {
    await show(FLOW);
    const user = userEvent.setup();

    doubleClick(underPointer(screen.getByText('Shop')));
    await screen.findByTestId('board-label-input');
    await user.keyboard('Loose{Enter}');

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual([
      { op: 'add-node', id: expect.stringMatching(/^n-/) as string, label: 'Loose' },
    ]);
  });

  it('drops a removed lane at once and keeps its nodes', async () => {
    const queryClient = await show(FLOW);
    const next = lanedBoard(['Shop'], ['Shop/Order', 'Pack'], ['Order>Pack:go']);

    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));

    await waitFor(() => expect(screen.getAllByTestId('board-lane')).toHaveLength(1));
    expect(node('Pack')).toBeInTheDocument();
    expect(screen.queryByTestId('board-node-removing')).not.toBeInTheDocument();
  });
});
