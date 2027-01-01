import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, type MockDiscussion } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  drawingReady,
  flowNode,
  node,
  placeOf,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptReplies } from './keptReplies';
import { forgetKeptViews } from './keptViews';
import { useCommentsRequestStore } from './openBoardComments';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * The drawing keeps room beside every edge label for its comment badge, so it
 * is laid out the same whether or not its edges have comments, and whether or
 * not the comment drawer is open on one of them.
 */

const PATH = 'fork.board.json';
const AT = '2026-12-20T02:00:00Z';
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
  forgetBoardLayouts();
  forgetKeptViews();
  forgetKeptReplies();
});
afterAll(() => server.close());

beforeEach(() => {
  forgetBoardLayouts();
  forgetBoardChoices();
  useCommentsRequestStore.setState({ request: null });
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

/**
 * One node with two labelled edges to two nodes beside each other, whose labels
 * stand side by side. `id` tells the boards apart, so that the layout one of
 * them keeps is never the start of the other's.
 */
function fork(id: string): Board {
  const node = (nodeId: string, label: string) => ({
    id: nodeId,
    label,
    note: null,
    lane: null,
    group: null,
  });
  return {
    id,
    title: 'Fork',
    groups: [],
    lanes: [],
    nodes: [node('n0', 'Order'), node('n1', 'Stock'), node('n2', 'Payment')],
    edges: [
      { id: 'e0', from: 'n0', to: 'n1', label: 'reserve the stock' },
      { id: 'e1', from: 'n0', to: 'n2', label: 'charge the card' },
    ],
  };
}

/** A discussion of one comment on the edge `edge`. */
function discussionOn(edge: string): MockDiscussion {
  return {
    id: `t-${edge}`,
    target: { kind: 'edge', id: edge },
    started_at: AT,
    comments: [{ author: 'person', written_at: AT, body: 'Is this right?' }],
    personRead: 1,
  };
}

/** Where the nodes and the edge labels are drawn on the drawing, by their labels. */
function drawn(): Record<string, { x: number; y: number }> {
  const at = (element: HTMLElement) => {
    const { x, y } = placeOf(element);
    expect([x, y].every(Number.isFinite)).toBe(true);
    return { x, y };
  };
  return Object.fromEntries([
    ...['Order', 'Stock', 'Payment'].map((label) => [label, at(flowNode(node(label)))]),
    ...screen.getAllByTestId('board-edge-label').map((label) => [label.textContent ?? '', at(label)]),
  ]);
}

/** Show `board` at {@link PATH}, with `discussions` on it, and wait until it is drawn. */
async function show(board: Board, discussions: MockDiscussion[]): Promise<void> {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board }]);
  mockApi.setBoardComments(board.id, discussions);
  renderPane();
  await screen.findByText('Order');
  await drawingReady();
}

describe('the layout of a board whose edge labels have comments', () => {
  it('is the layout of the same board without them, with the comment drawer open or not', async () => {
    const user = userEvent.setup();
    await show(fork('b-plain'), []);
    const plain = drawn();
    expect(Object.keys(plain)).toHaveLength(5);
    expect(screen.queryAllByTestId('board-comment-badge')).toEqual([]);
    cleanup();
    forgetBoardLayouts();
    forgetBoardChoices();

    await show(fork('b-commented'), [discussionOn('e0'), discussionOn('e1')]);
    await waitFor(() => expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(2));

    expect(drawn()).toEqual(plain);

    const badge = document.querySelector<HTMLElement>(
      '[data-testid="board-comment-badge"][data-edge="e0"]',
    ) as HTMLElement;
    await user.click(badge);
    await screen.findByTestId('board-comment-drawer');
    expect(drawn()).toEqual(plain);
  });
});
