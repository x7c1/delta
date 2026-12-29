import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  deliverBoardChanged,
  drawingReady,
  LAYOUT_WAIT,
  node,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptViews } from './keptViews';
import { lanedBoard } from './laneLayout.testkit';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/** Drawing a board's lanes in the pane, against the mock backend. */

const PATH = 'flow.board.json';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);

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
  await screen.findByText(board.nodes[0].label, {}, LAYOUT_WAIT);
  await drawingReady();
  return queryClient;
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

  it('drops a removed lane at once and keeps its nodes', async () => {
    const queryClient = await show(FLOW);
    const next = lanedBoard(['Shop'], ['Shop/Order', 'Pack'], ['Order>Pack:go']);

    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));

    await waitFor(() => expect(screen.getAllByTestId('board-lane')).toHaveLength(1));
    expect(node('Pack')).toBeInTheDocument();
    expect(screen.queryByTestId('board-node-removing')).not.toBeInTheDocument();
  });

  it('marks a lane at once while its name is pointed at, and not for the rest of it', async () => {
    await show(FLOW);
    const lane = () => screen.getByRole('group', { name: 'Shop' });
    const header = () => within(lane()).getByTestId('board-lane-header');

    fireEvent.mouseEnter(lane());
    expect(lane()).not.toHaveAttribute('data-hovered');
    fireEvent.mouseLeave(lane());

    fireEvent.mouseEnter(header());
    expect(lane()).toHaveAttribute('data-hovered', 'true');
    expect(lane()).toHaveClass('delta-board-hovered');
    expect(screen.getByRole('group', { name: 'Warehouse' })).not.toHaveAttribute('data-hovered');

    fireEvent.mouseLeave(header());
    expect(lane()).not.toHaveAttribute('data-hovered');
    expect(lane()).not.toHaveClass('delta-board-hovered');
  });

  it('does not mark a lane brought back after it was removed while its name was pointed at', async () => {
    const queryClient = await show(FLOW);
    const warehouse = () => screen.getByRole('group', { name: 'Warehouse' });
    fireEvent.mouseEnter(within(warehouse()).getByTestId('board-lane-header'));
    expect(warehouse()).toHaveAttribute('data-hovered', 'true');

    // The header goes from under the pointer, so no mouseleave comes for it; the
    // pointer goes elsewhere before the lane comes back (by an undo, say).
    const without = lanedBoard(['Shop'], ['Shop/Order', 'Pack'], ['Order>Pack:go']);
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: without }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(without));
    await waitFor(() => expect(screen.getAllByTestId('board-lane')).toHaveLength(1), LAYOUT_WAIT);
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: FLOW }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(FLOW));
    await waitFor(() => expect(screen.getAllByTestId('board-lane')).toHaveLength(2), LAYOUT_WAIT);

    expect(warehouse()).not.toHaveAttribute('data-hovered');
    expect(warehouse()).not.toHaveClass('delta-board-hovered');
  });
});
