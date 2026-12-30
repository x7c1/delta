import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  deliverBoardChanged,
  doubleClick,
  drawingReady,
  drawingsTimeout,
  LAYOUT_WAIT,
  node,
  renderPane,
  stubBoardBrowser,
  warmUpPane,
} from './BoardPane.testkit';
import { groupedBoard } from './groupLayout.testkit';
import { forgetKeptViews } from './keptViews';
import { REMOVAL_MS } from './removals';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/** Drawing a board's groups in the pane, against the mock backend. */

const PATH = 'network.board.json';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpPane(mockApi);
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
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

/** The names of the frames drawn, from the back to the front. */
function frames(): (string | null)[] {
  return screen.queryAllByTestId('board-group').map((frame) => frame.getAttribute('aria-label'));
}

/**
 * Keep every timer that would end a removal (see `Removals`) from running, so a
 * removed node is shown until the test ends. Other timers run as usual.
 */
function holdRemovalTimers() {
  const realSetTimeout = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    handler: TimerHandler,
    delay?: number,
    ...args: unknown[]
  ) =>
    delay === REMOVAL_MS
      ? realSetTimeout(() => undefined, 0)
      : realSetTimeout(handler, delay, ...args)) as typeof setTimeout);
}

/** An inner group listed before the one around it, which holds lanes too. */
const NETWORK = groupedBoard(
  ['VPC/Subnet', 'VPC'],
  ['VPC/Shop', 'VPC/Depot'],
  ['Client', 'Subnet/API', 'Shop/Pick', 'Depot/Pack'],
  ['Client>API:asks', 'API>Pick', 'Pick>Pack:go'],
);

// The most any test here waits for is three drawings: the board, then the one
// without a group and the one with it again.
describe('BoardPane with groups', drawingsTimeout(3), () => {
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

  it('gives the input for a label the colour of the lane or the group it lies on', async () => {
    await show(
      groupedBoard(
        ['VPC'],
        ['VPC/Shop'],
        ['VPC/API', 'VPC/DB', 'Shop/Pick', 'Shop/Pack', 'Client', 'Page'],
        ['API>DB:reads', 'Pick>Pack:go', 'Client>Page:opens'],
      ),
    );

    // Its classes while it is open: once closed, the element may be the label's.
    const classesOfInput = async (text: string) => {
      doubleClick(screen.getByText(text));
      const editor = await screen.findByTestId('board-edge-label-editor');
      const classes = [...editor.classList];
      fireEvent.keyDown(within(editor).getByRole('textbox'), { key: 'Escape' });
      return classes;
    };
    const onGroup = await classesOfInput('reads');
    expect(onGroup).toContain('delta-board-on-group');
    const onLane = await classesOfInput('go');
    expect(onLane).toContain('delta-board-on-lane');
    expect(onLane).not.toContain('delta-board-on-group');
    const onDrawing = await classesOfInput('opens');
    expect(onDrawing).not.toContain('delta-board-on-group');
    expect(onDrawing).not.toContain('delta-board-on-lane');
  });

  it('drops a removed group at once, while a node removed with it is still shown', async () => {
    const queryClient = await show(NETWORK);
    // The removed node stays for REMOVAL_MS from the version that removed it; the
    // new layout may take longer than that on a loaded machine. Its timer is held
    // back, so the node is still shown however long the layout takes.
    holdRemovalTimers();
    const next: Board = {
      ...NETWORK,
      groups: NETWORK.groups.filter(({ id }) => id !== 'Subnet'),
      nodes: NETWORK.nodes.filter(({ id }) => id !== 'API'),
      edges: NETWORK.edges.filter(({ from, to }) => from !== 'API' && to !== 'API'),
    };

    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));

    // The frames are drawn from the new layout in the render that takes it in,
    // the nodes only once React Flow has synced them into its store in an
    // effect after that, so both are waited for.
    await waitFor(() => {
      expect(frames()).toEqual(['VPC']);
      expect(screen.getByTestId('board-node-removing')).toHaveTextContent('API');
    }, LAYOUT_WAIT);
  });

  it('marks a group’s frame at once while its name is pointed at, and not for the rest of it', async () => {
    await show(NETWORK);
    const frame = (group: string) => screen.getByRole('group', { name: group });
    const name = (group: string) =>
      screen
        .getAllByTestId('board-group-name')
        .find((each) => each.textContent === group) as HTMLElement;

    fireEvent.mouseEnter(frame('VPC'));
    expect(frame('VPC')).not.toHaveAttribute('data-hovered');
    fireEvent.mouseLeave(frame('VPC'));

    fireEvent.mouseEnter(name('VPC'));
    expect(frame('VPC')).toHaveAttribute('data-hovered', 'true');
    expect(frame('VPC')).toHaveClass('delta-board-hovered');
    expect(frame('Subnet')).not.toHaveAttribute('data-hovered');

    fireEvent.mouseLeave(name('VPC'));
    expect(frame('VPC')).not.toHaveAttribute('data-hovered');
    expect(frame('VPC')).not.toHaveClass('delta-board-hovered');
  });

  it('does not mark a group brought back after it was removed while its name was pointed at', async () => {
    const queryClient = await show(NETWORK);
    const subnet = () => screen.getByRole('group', { name: 'Subnet' });
    const names = screen.getAllByTestId('board-group-name');
    fireEvent.mouseEnter(names.find((each) => each.textContent === 'Subnet') as HTMLElement);
    expect(subnet()).toHaveAttribute('data-hovered', 'true');

    // The name goes from under the pointer, so no mouseleave comes for it; the
    // pointer goes elsewhere before the group comes back (by an undo, say).
    const without: Board = {
      ...NETWORK,
      groups: NETWORK.groups.filter(({ id }) => id !== 'Subnet'),
      nodes: NETWORK.nodes.map((each) => (each.id === 'API' ? { ...each, group: 'VPC' } : each)),
    };
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: without }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(without));
    await waitFor(() => expect(frames()).toEqual(['VPC']), LAYOUT_WAIT);
    mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: NETWORK }]);
    deliverBoardChanged(queryClient, PATH, mockBoardRevision(NETWORK));
    await waitFor(() => expect(frames()).toEqual(['VPC', 'Subnet']), LAYOUT_WAIT);

    expect(subnet()).not.toHaveAttribute('data-hovered');
    expect(subnet()).not.toHaveClass('delta-board-hovered');
  });
});
