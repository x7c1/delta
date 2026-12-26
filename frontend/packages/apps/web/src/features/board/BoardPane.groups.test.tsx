import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import { drawingReady, node, renderPane, stubBoardBrowser, warmUpLayout } from './BoardPane.testkit';
import { forgetKeptViews } from './keptViews';
import { lanedBoard } from './laneLayout.testkit';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/** Opening a board with groups, which the pane does not draw, against the mock backend. */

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

/** `board` with a group in another, its first node in the inner one and its lanes in the outer. */
function grouped(board: Board): Board {
  return {
    ...board,
    groups: [
      { id: 'subnet', label: 'Subnet', group: 'vpc' },
      { id: 'vpc', label: 'VPC', group: null },
    ],
    lanes: board.lanes.map((lane) => ({ ...lane, group: 'vpc' })),
    nodes: board.nodes.map((entry, index) => (index === 0 ? { ...entry, group: 'subnet' } : entry)),
  };
}

describe('BoardPane with groups', () => {
  it.each<[string, Board, string[]]>([
    ['without lanes', lanedBoard([], ['API', 'DB'], ['API>DB:reads']), []],
    ['with lanes', lanedBoard(['Shop'], ['API', 'Shop/Pick'], ['API>Pick:asks']), ['Shop']],
  ])('opens a board %s and shows its nodes, its groups not drawn', async (_, board, lanes) => {
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: grouped(board) }]);
    mockApi.setBoardComments(board.id, [
      {
        id: 't-1',
        target: { kind: 'group', id: 'vpc' },
        started_at: '2026-12-26T00:00:00Z',
        comments: [{ author: 'agent', written_at: '2026-12-26T00:00:00Z', body: 'One per region?' }],
        personRead: 0,
      },
    ]);
    renderPane();
    await screen.findByText('API');
    await drawingReady();

    for (const { label } of board.nodes) {
      expect(node(label)).toBeInTheDocument();
    }
    expect(screen.queryAllByTestId('board-lane').map((lane) => lane.textContent)).toEqual(lanes);
    expect(screen.queryByText('VPC')).not.toBeInTheDocument();
    expect(screen.queryByText('Subnet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('board-comment-badge')).not.toBeInTheDocument();
  });
});
