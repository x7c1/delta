import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
import type { Board, BoardOp } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  click,
  doubleClick,
  doubleClickAt,
  drawingReady,
  emptySpace,
  flowNode,
  node,
  placeOf,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  toolbarButtonNames,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptViews } from './keptViews';
import { lanedBoard } from './laneLayout.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Editing a board's lanes in the pane, against the mock backend: adding,
 * renaming, moving and removing lanes, choosing a node's lane, the lane a new
 * node goes in, and undoing each.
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
});
afterAll(() => server.close());

beforeEach(() => {
  posted.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetKeptViews();
  forgetPersonRevisions();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

const UNDO = '{Control>}z{/Control}';
const REDO = '{Control>}{Shift>}z{/Shift}{/Control}';

/** Three lanes, with a node in each of the first two and one in none. */
const FLOW = lanedBoard(
  ['shop', 'depot', 'bank'],
  ['shop/order', 'depot/pack', 'loose'],
  ['order>pack:go'],
);
/** The nodes of `FLOW` on a board with no lane. */
const PLAIN = lanedBoard([], ['order', 'pack'], ['order>pack:go']);

async function show(board: Board) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board }]);
  renderPane();
  await screen.findByText(board.nodes[0].label);
  await drawingReady();
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

/** The names of the lanes drawn, from left to right. */
function laneNames(): (string | null)[] {
  return screen.queryAllByTestId('board-lane').map((lane) => lane.getAttribute('aria-label'));
}

function header(lane: string): HTMLElement {
  return within(screen.getByRole('group', { name: lane })).getByTestId('board-lane-header');
}

/** Where the band of `lane` is, in the drawing's coordinates. */
function band(lane: string) {
  return placeOf(screen.getByRole('group', { name: lane }));
}

/** Which lane's band the node `drawn` is drawn in, or `null`. */
function laneAround(drawn: HTMLElement): string | null {
  const { x, y } = placeOf(flowNode(drawn));
  return (
    laneNames().find((name) => {
      const at = band(name as string);
      return x >= at.x && x <= at.x + at.width && y >= at.y && y <= at.y + at.height;
    }) ?? null
  );
}

async function expectPosted(...batches: BoardOp[][]) {
  await waitFor(() => expect(posted).toHaveLength(batches.length));
  expect(posted).toEqual(batches);
}

/** The board as the mock backend holds it now, after `count` batches. */
async function boardAfter(count: number): Promise<Board> {
  await waitFor(() => expect(posted).toHaveLength(count));
  const response = await fetch(
    `http://localhost/api/sessions/${SESSION_ID}/board?path=${encodeURIComponent(PATH)}`,
  );
  return ((await response.json()) as { board: Board }).board;
}

/** Press a toolbar's button, once the toolbar is shown (it waits for nodes to settle). */
async function press(user: User, name: string) {
  await user.click(await screen.findByRole('button', { name }));
}

/** Undo the one edit made and redo it, checking the board each gives. */
async function undoneAndRedone(user: User, before: Board, after: Board) {
  screen.getByTestId('board-view').focus();
  await user.keyboard(UNDO);
  expect(await boardAfter(2)).toEqual(before);
  await waitFor(() => expect(laneNames()).toEqual(before.lanes.map((lane) => lane.label)));
  await user.keyboard(REDO);
  expect(await boardAfter(3)).toEqual(after);
  await waitFor(() => expect(laneNames()).toEqual(after.lanes.map((lane) => lane.label)));
}

describe('BoardPane editing lanes', () => {
  describe('adding', () => {
    it('adds a lane at the right end: a draft until its name is confirmed', async () => {
      const user = await show(FLOW);
      const tools = within(screen.getByTestId('board-tools'));
      expect(tools.getAllByRole('button').map((tool) => tool.dataset.tool)).toEqual([
        'add-node',
        'add-lane',
        'add-group',
      ]);
      const tool = tools.getByRole('button', { name: 'Add a lane' });
      expect(tool).toHaveAttribute('title', 'Add a lane');
      expect(tool.querySelector('svg[data-icon="add-lane"]')).not.toBeNull();

      await user.click(tool);

      const input = await screen.findByTestId('board-lane-input');
      expect(input).toHaveFocus();
      expect(input).toHaveValue('');
      expect(laneNames()).toEqual(['shop', 'depot', 'bank', 'New lane']);
      expect(screen.getByRole('group', { name: 'New lane' })).toHaveAttribute('data-draft', 'true');
      await settle();
      expect(posted).toEqual([]);

      await user.keyboard('Courier{Enter}');

      const after = await boardAfter(1);
      const id = after.lanes[3].id;
      expect(id).toMatch(/^l-[0-9a-f]{8}$/);
      expect(posted).toEqual([[{ op: 'add-lane', id, label: 'Courier' }]]);
      await waitFor(() =>
        expect(screen.getByRole('group', { name: 'Courier' })).not.toHaveAttribute('data-draft'),
      );
      expect(header('Courier')).toHaveAttribute('data-selected', 'true');
      await undoneAndRedone(user, FLOW, after);
    });

    it('confirms the name when the input is left', async () => {
      const user = await show(PLAIN);
      await press(user, 'Add a lane');
      const input = await screen.findByTestId('board-lane-input');
      await user.keyboard('Shop');

      fireEvent.blur(input);

      expect((await boardAfter(1)).lanes).toMatchObject([{ label: 'Shop' }]);
    });

    it.each(['Courier{Escape}', '  {Enter}'])('drops the draft on %j', async (keys) => {
      const user = await show(FLOW);
      await press(user, 'Add a lane');
      await screen.findByTestId('board-lane-input');

      await user.keyboard(keys);

      await waitFor(() => expect(laneNames()).toEqual(['shop', 'depot', 'bank']));
      expect(screen.queryByTestId('board-lane-toolbar')).not.toBeInTheDocument();
      expect(screen.getByTestId('board-view')).toHaveFocus();
      await settle();
      expect(posted).toEqual([]);
    });

    it('takes the draft away and says why when the lane is refused', async () => {
      const user = await show(FLOW);
      server.use(
        http.post('*/api/sessions/:id/board/ops', () =>
          HttpResponse.json(
            { error: 'operation 0: no', code: 'board_ops_refused', kind: 'invalid_id', index: 0 },
            { status: 422 },
          ),
        ),
      );
      await press(user, 'Add a lane');
      await screen.findByTestId('board-lane-input');
      await user.keyboard('Courier{Enter}');

      expect(await screen.findByTestId('board-edit-error')).toHaveTextContent('operation 0: no');
      await waitFor(() => expect(laneNames()).toEqual(['shop', 'depot', 'bank']));
    });
  });

  describe('selecting', () => {
    it('selects a lane by its header, in place of a node or an edge, and the other way round', async () => {
      const user = await show(FLOW);
      click(flowNode(node('order')));

      click(header('shop'));

      expect(header('shop')).toHaveAttribute('data-selected', 'true');
      expect(node('order')).not.toHaveAttribute('data-selected');
      expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();
      const toolbar = screen.getByTestId('board-lane-toolbar');
      expect(toolbarButtonNames(toolbar)).toEqual(['Move left', 'Move right', 'Discussions', 'Remove']);
      for (const button of within(toolbar).getAllByRole('button')) {
        expect(button).toHaveAttribute('title', button.getAttribute('aria-label'));
      }

      click(screen.getByTestId('board-edge-label'));
      expect(header('shop')).not.toHaveAttribute('data-selected');
      expect(screen.getByTestId('board-edge-toolbar')).toBeInTheDocument();

      click(header('depot'));
      expect(screen.queryByTestId('board-edge-toolbar')).not.toBeInTheDocument();
      click(flowNode(node('order')));
      expect(header('depot')).not.toHaveAttribute('data-selected');
      expect(screen.queryByTestId('board-lane-toolbar')).not.toBeInTheDocument();

      click(header('shop'));
      click(emptySpace());
      expect(header('shop')).not.toHaveAttribute('data-selected');

      click(header('shop'));
      await user.keyboard('{Escape}');
      expect(header('shop')).not.toHaveAttribute('data-selected');
      await settle();
      expect(posted).toEqual([]);
    });

    it('lets the pointer through the rest of the band', async () => {
      await show(FLOW);

      expect(screen.getByRole('group', { name: 'shop' })).toHaveStyle({ pointerEvents: 'none' });
      expect(header('shop')).toHaveStyle({ pointerEvents: 'auto' });
    });
  });

  describe('renaming', () => {
    it('renames by a double-click on the header, and undoes it', async () => {
      const user = await show(FLOW);

      doubleClick(header('depot'));

      const input = await screen.findByTestId('board-lane-input');
      expect(input).toHaveValue('depot');
      await user.clear(input);
      await user.keyboard('Warehouse{Enter}');

      await expectPosted([{ op: 'set-lane', id: 'depot', label: 'Warehouse' }]);
      await undoneAndRedone(user, FLOW, {
        ...FLOW,
        lanes: [FLOW.lanes[0], { ...FLOW.lanes[1], label: 'Warehouse' }, FLOW.lanes[2]],
      });
    });

    it('draws no frame round the band of a lane whose name is in an input', async () => {
      await show(FLOW);
      const shop = screen.getByRole('group', { name: 'shop' });
      click(header('shop'));
      await waitFor(() => expect(shop).toHaveClass('delta-board-selected'));

      doubleClick(header('shop'));
      await screen.findByTestId('board-lane-input');
      fireEvent.mouseEnter(header('shop'));

      expect(header('shop')).toHaveAttribute('data-selected', 'true');
      for (const look of ['delta-board-selected', 'delta-board-hovered', 'delta-board-discussions-open']) {
        expect(shop).not.toHaveClass(look);
      }
    });

    it('opens the name by Enter; Delete, Enter and Escape typed in it are its own', async () => {
      const user = await show(FLOW);
      click(header('shop'));
      await user.keyboard('{Enter}');
      const input = await screen.findByTestId('board-lane-input');
      expect(screen.queryByTestId('board-lane-toolbar')).not.toBeInTheDocument();

      await user.keyboard('{Delete}{Backspace}Kiosk{Escape}');

      expect(input).not.toBeInTheDocument();
      expect(header('shop')).toHaveAttribute('data-selected', 'true');
      await user.keyboard('{Enter}');
      await screen.findByTestId('board-lane-input');
      await user.keyboard('{Enter}');
      await user.keyboard('{Enter}');
      await user.clear(await screen.findByTestId('board-lane-input'));
      await user.keyboard('{Enter}');

      await settle();
      expect(posted).toEqual([]);
      expect(laneNames()).toEqual(['shop', 'depot', 'bank']);
    });
  });

  describe('moving', () => {
    const inOrder = (...ids: string[]): Board => ({
      ...FLOW,
      lanes: ids.map((id) => ({ id, label: id, group: null })),
    });

    it.each([
      ['shop', 'Move right', 'bank', ['depot', 'shop', 'bank']],
      ['depot', 'Move right', null, ['shop', 'bank', 'depot']],
      ['bank', 'Move left', 'depot', ['shop', 'bank', 'depot']],
    ] as const)('moves %s with %s, and undoes it', async (lane, button, before, order) => {
      const user = await show(FLOW);
      click(header(lane));

      await press(user, button);

      await expectPosted([{ op: 'set-lane', id: lane, before }]);
      await waitFor(() => expect(laneNames()).toEqual(order));
      expect(header(lane)).toHaveAttribute('data-selected', 'true');
      await undoneAndRedone(user, FLOW, inOrder(...order));
    });

    it('disables the button that leads past either end', async () => {
      await show(FLOW);
      const disabled = (lane: string) => {
        click(header(lane));
        return within(screen.getByTestId('board-lane-toolbar'))
          .getAllByRole<HTMLButtonElement>('button')
          .filter((button) => button.disabled)
          .map((button) => button.title);
      };

      expect(disabled('shop')).toEqual(['Move left']);
      expect(disabled('depot')).toEqual([]);
      expect(disabled('bank')).toEqual(['Move right']);
    });

    it('moves on from where the move before it left the lane, though not drawn yet', async () => {
      await show(FLOW);
      click(header('shop'));
      const button = screen.getByRole('button', { name: 'Move right' });

      fireEvent.click(button);
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() => expect(laneNames()).toEqual(['depot', 'bank', 'shop']));
      await settle();
      expect(posted).toEqual([
        [{ op: 'set-lane', id: 'shop', before: 'bank' }],
        [{ op: 'set-lane', id: 'shop', before: null }],
      ]);
    });
  });

  describe('removing', () => {
    it.each([
      ['the button', (user: User) => press(user, 'Remove')],
      ['Delete', (user: User) => user.keyboard('{Delete}')],
      ['Backspace', (user: User) => user.keyboard('{Backspace}')],
    ] as const)('removes the lane with %s, and brings it back whole', async (_, remove) => {
      const user = await show(FLOW);
      click(header('shop'));

      await remove(user);

      await expectPosted([{ op: 'remove-lane', id: 'shop' }]);
      await waitFor(() => expect(laneNames()).toEqual(['depot', 'bank']));
      expect(node('order')).toBeInTheDocument();
      await waitFor(() => expect(laneAround(node('order'))).toBeNull());
      expect(screen.getByTestId('board-view')).toHaveFocus();
      await undoneAndRedone(user, FLOW, {
        ...FLOW,
        lanes: FLOW.lanes.slice(1),
        nodes: FLOW.nodes.map((entry) => (entry.id === 'order' ? { ...entry, lane: null } : entry)),
      });
    });
  });

  describe('a node’s lane', () => {
    const withPackIn = (lane: string | null): Board => ({
      ...FLOW,
      nodes: FLOW.nodes.map((entry) => (entry.id === 'pack' ? { ...entry, lane } : entry)),
    });

    async function openMenu(user: User, label: string) {
      click(flowNode(node(label)));
      await press(user, 'Lane');
      return screen.getByRole('menu', { name: 'Lane' });
    }

    it('is chosen from a menu of the lanes in order and "No lane"', async () => {
      const user = await show(FLOW);
      const menu = await openMenu(user, 'pack');
      const items = within(menu).getAllByRole('menuitemradio');
      expect(items.map((item) => item.textContent)).toEqual(['shop', 'depot', 'bank', 'No lane']);
      expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual([
        'false',
        'true',
        'false',
        'false',
      ]);

      await user.click(items[2]);

      await expectPosted([{ op: 'set-node', id: 'pack', lane: 'bank' }]);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      await waitFor(() => expect(laneAround(node('pack'))).toBe('bank'));
      await undoneAndRedone(user, FLOW, withPackIn('bank'));
    });

    it('is chosen with the keyboard, whose keys do not act on the board', async () => {
      const user = await show(FLOW);
      const menu = await openMenu(user, 'pack');
      expect(within(menu).getByRole('menuitemradio', { name: 'depot' })).toHaveFocus();

      await user.keyboard('{Delete}{Escape}');
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(node('pack')).toHaveAttribute('data-selected', 'true');
      expect(screen.getByRole('button', { name: 'Lane' })).toHaveFocus();

      await user.keyboard('{Enter}');
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(screen.getByRole('menuitemradio', { name: 'No lane' })).toHaveFocus();
      await user.keyboard('{Enter}');

      await expectPosted([{ op: 'set-node', id: 'pack', lane: null }]);
      await waitFor(() => expect(laneAround(node('pack'))).toBeNull());
      // The toolbar went while the nodes moved; the drawing has its focus.
      expect(screen.getByTestId('board-view')).toContainElement(
        document.activeElement as HTMLElement,
      );
      await undoneAndRedone(user, FLOW, withPackIn(null));
    });

    it('changes nothing when the current one is chosen', async () => {
      const user = await show(FLOW);
      await user.click(
        within(await openMenu(user, 'pack')).getByRole('menuitemradio', { name: 'depot' }),
      );
      await user.click(
        within(await openMenu(user, 'loose')).getByRole('menuitemradio', { name: 'No lane' }),
      );

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      await settle();
      expect(posted).toEqual([]);
    });

    it('is not offered on a board without lanes', async () => {
      await show(PLAIN);
      click(flowNode(node('order')));

      expect(toolbarButtonNames(screen.getByTestId('board-node-toolbar'))).toEqual([
        'Add after',
        'Note',
        'Discussions',
        'Remove',
      ]);
    });
  });

  describe('adding a node', () => {
    const inLane = (lane: string | undefined): BoardOp => ({
      op: 'add-node',
      id: expect.stringMatching(/^n-/) as string,
      label: 'fresh',
      ...(lane === undefined ? {} : { lane }),
    });

    it('puts one added after a node in that node’s lane, where its draft is drawn', async () => {
      const user = await show(FLOW);
      click(flowNode(node('pack')));
      await press(user, 'Add after');
      expect(laneAround(await screen.findByTestId('board-label-input'))).toBe('depot');

      await user.keyboard('fresh{Enter}');

      const after = await boardAfter(1);
      expect(posted[0]).toEqual([
        inLane('depot'),
        { op: 'add-edge', from: 'pack', to: after.nodes[3].id },
      ]);
      await waitFor(() => expect(laneAround(node('fresh'))).toBe('depot'));
      screen.getByTestId('board-view').focus();
      await user.keyboard(UNDO);
      expect(await boardAfter(2)).toEqual(FLOW);
      await user.keyboard(REDO);
      expect(await boardAfter(3)).toEqual(after);
    });

    it('puts one added by a double-click inside a band in that lane', async () => {
      const user = await show(FLOW);
      const { x, y, width, height } = band('bank');

      doubleClickAt(x + width / 2, y + height - 5);
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');

      await expectPosted([inLane('bank')]);
    });

    it('puts one added outside every band, or by the tool, in no lane', async () => {
      const user = await show(FLOW);
      const { x, y } = band('shop');

      doubleClickAt(x - 40, y - 40);
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');
      await expectPosted([inLane(undefined)]);
      await waitFor(() => expect(document.querySelector('[data-draft]')).toBeNull());

      await user.click(within(screen.getByTestId('board-tools')).getAllByRole('button')[0]);
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');
      await expectPosted([inLane(undefined)], [inLane(undefined)]);
    });
  });
});
