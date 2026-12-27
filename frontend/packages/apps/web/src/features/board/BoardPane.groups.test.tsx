import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  deliverBoardChanged,
  drawingReady,
  emptySpace,
  node,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { groupedBoard } from './groupLayout.testkit';
import { forgetKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/** Drawing a board's groups in the pane, against the mock backend. */

const PATH = 'network.board.json';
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
  await screen.findByText(board.nodes[0].label);
  await drawingReady();
  return queryClient;
}

/** The names of the frames drawn, from the back to the front. */
function frames(): (string | null)[] {
  return screen.queryAllByTestId('board-group').map((frame) => frame.getAttribute('aria-label'));
}

/** Where `element` is placed on the drawing. */
function placeOf(element: HTMLElement) {
  const { transform, width, height } = element.style;
  const [x, y] = (transform.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
  return { x, y, width: parseFloat(width), height: parseFloat(height) };
}

/** An inner group listed before the one around it, which holds lanes too. */
const NETWORK = groupedBoard(
  ['VPC/Subnet', 'VPC'],
  ['VPC/Shop', 'VPC/Depot'],
  ['Client', 'Subnet/API', 'Shop/Pick', 'Depot/Pack'],
  ['Client>API:asks', 'API>Pick', 'Pick>Pack:go'],
);

describe('BoardPane with groups', () => {
  it('draws each group with its name, inner frames in front, behind the nodes', async () => {
    await show(NETWORK);

    expect(frames()).toEqual(['VPC', 'Subnet']);
    for (const frame of screen.getAllByTestId('board-group')) {
      const name = frame.getAttribute('aria-label') as string;
      expect(screen.getByRole('group', { name })).toBe(frame);
      // `.delta-board-group` is what board.css puts behind lanes, edges and nodes.
      expect(frame).toHaveClass('delta-board-group');
      expect(frame.closest('.react-flow__viewport')).toBe(
        node('API').closest('.react-flow__viewport'),
      );
    }
    expect(screen.getAllByTestId('board-group-name').map((name) => name.textContent)).toEqual([
      'VPC',
      'Subnet',
    ]);
    expect(screen.getAllByTestId('board-lane').map((lane) => lane.textContent)).toEqual([
      'Shop',
      'Depot',
    ]);
  });

  it('breaks an edge under its label in the colour of the lane or the group it lies on', async () => {
    await show(
      groupedBoard(
        ['VPC'],
        ['VPC/Shop'],
        ['VPC/API', 'VPC/DB', 'Shop/Pick', 'Shop/Pack', 'Client', 'Page'],
        ['API>DB:reads', 'Pick>Pack:go', 'Client>Page:opens'],
      ),
    );

    const label = (text: string) =>
      screen.getAllByTestId('board-edge-label').find((each) => each.textContent === text);
    expect(label('reads')).toHaveClass('delta-board-on-group');
    expect(label('go')).toHaveClass('delta-board-on-lane');
    expect(label('go')).not.toHaveClass('delta-board-on-group');
    expect(label('opens')).not.toHaveClass('delta-board-on-group');
    expect(label('opens')).not.toHaveClass('delta-board-on-lane');
  });

  it('takes a double-click on a frame or its name as one on empty space', async () => {
    await show(NETWORK);
    const [frame] = screen.getAllByTestId('board-group');
    const [name] = screen.getAllByTestId('board-group-name');

    for (const element of [frame, name]) {
      // The pointer passes through to the drawing behind.
      expect(element).toHaveStyle({ pointerEvents: 'none' });
      const { x, y } = placeOf(element);
      fireEvent.doubleClick(emptySpace(), { clientX: x + 4, clientY: y + 4 });

      const input = await screen.findByRole('textbox', { name: 'Node name' });
      expect(screen.getAllByTestId('board-node')).toHaveLength(NETWORK.nodes.length + 1);
      fireEvent.keyDown(input, { key: 'Escape' });
      await waitFor(() =>
        expect(screen.getAllByTestId('board-node')).toHaveLength(NETWORK.nodes.length),
      );
    }
  });

  it('drops a removed group at once, while a node removed with it is still shown', async () => {
    const queryClient = await show(NETWORK);
    const next: Board = {
      ...NETWORK,
      groups: NETWORK.groups.filter(({ id }) => id !== 'Subnet'),
      nodes: NETWORK.nodes.filter(({ id }) => id !== 'API'),
      edges: NETWORK.edges.filter(({ from, to }) => from !== 'API' && to !== 'API'),
    };

    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));

    await waitFor(() => expect(frames()).toEqual(['VPC']));
    expect(screen.getByTestId('board-node-removing')).toHaveTextContent('API');
  });

  it('shows no badge for threads on a group', async () => {
    mockApi.setBoardComments(NETWORK.id, [
      {
        id: 't-1',
        target: { kind: 'group', id: 'VPC' },
        started_at: '2026-12-26T00:00:00Z',
        comments: [{ author: 'agent', written_at: '2026-12-26T00:00:00Z', body: 'One per region?' }],
        personRead: 0,
      },
    ]);
    await show(NETWORK);

    expect(screen.queryByTestId('board-comment-badge')).not.toBeInTheDocument();
  });
});
