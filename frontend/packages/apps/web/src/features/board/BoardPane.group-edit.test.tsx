import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi, mockBoardRevision } from '@delta/api-mocks';
import type { Board, BoardOp } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import { BoardCommentChip } from '../transcript/BoardCommentChip';
import { boardCommentMarks } from '../transcript/boardCommentMarks';
import {
  click,
  deliverBoardChanged,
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
import { groupedBoard } from './groupLayout.testkit';
import { forgetKeptViews, reloadKeptViews } from './keptViews';
import { lanedBoard } from './laneLayout.testkit';
import { useCommentsRequestStore } from './openBoardComments';
import { forgetPersonRevisions } from './personRevisions';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Editing a board's groups in the pane, against the mock backend: adding,
 * renaming, nesting and removing groups, what a node and a lane are in, the
 * group a new node or lane goes in, undoing each, and commenting on a group.
 */

const PATH = 'network.board.json';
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
  useCommentsRequestStore.setState({ request: null });
  mockApi.setBoardComments(NETWORK.id, []);
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

const UNDO = '{Control>}z{/Control}';
const REDO = '{Control>}{Shift>}z{/Shift}{/Control}';

/**
 * An inner group listed before the one around it, which holds a node and lanes
 * too; an empty group; and a lane in no group. What removing `vpc` moves is last
 * in its list, so that undoing it gives the very same board.
 */
const NETWORK = groupedBoard(
  ['office', 'vpc/subnet', 'vpc'],
  ['bank', 'vpc/shop', 'vpc/depot'],
  ['client', 'vpc/gate', 'subnet/api', 'shop/pick', 'depot/pack', 'bank/pay'],
  ['client>gate:asks', 'gate>api', 'pick>pack:go'],
);
/** A board with neither groups nor lanes. */
const PLAIN = lanedBoard([], ['order', 'pack'], ['order>pack:go']);

async function show(board: Board) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board }]);
  const queryClient = renderPane();
  await waitFor(() => node(board.nodes[0].label));
  await drawingReady();
  return { user: userEvent.setup(), queryClient };
}

type User = ReturnType<typeof userEvent.setup>;

/** The names of the frames drawn, sorted. */
function groupNames(): (string | null)[] {
  return screen
    .queryAllByTestId('board-group')
    .map((frame) => frame.getAttribute('aria-label'))
    .sort();
}

function frame(group: string): HTMLElement {
  return screen.getByRole('group', { name: group });
}

/** The name drawn on the frame of `group`, which takes its clicks. */
function nameOf(group: string): HTMLElement {
  return screen
    .getAllByTestId('board-group-name')
    .find((name) => name.textContent === group) as HTMLElement;
}

function laneHeader(lane: string): HTMLElement {
  return within(screen.getByRole('group', { name: lane })).getByTestId('board-lane-header');
}

/** Whether `inner` is drawn within `outer`. */
function isInside(inner: HTMLElement, outer: HTMLElement): boolean {
  const [a, b] = [placeOf(inner), placeOf(outer)];
  return a.x > b.x && a.y > b.y && a.x + a.width < b.x + b.width && a.y + a.height < b.y + b.height;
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

/** The menu that the button `name` of the toolbar opens. */
async function openMenu(user: User, name: string) {
  await press(user, name);
  return screen.getByRole('menu', { name });
}

/** The accessible names of a menu's items, in order. */
function itemNames(menu: HTMLElement): string[] {
  return within(menu)
    .getAllByRole('menuitemradio')
    .map((item) => item.getAttribute('aria-label') ?? (item.textContent as string));
}

function checkedItem(menu: HTMLElement): string | undefined {
  return itemNames(menu)[
    within(menu)
      .getAllByRole('menuitemradio')
      .findIndex((item) => item.getAttribute('aria-checked') === 'true')
  ];
}

/** Check that exactly `ops` were posted, then undo and redo them, checking the board each gives. */
async function writes(user: User, before: Board, ops: BoardOp[]) {
  const after = await boardAfter(1);
  expect(posted[0]).toEqual(ops);
  await waitFor(() => expect(document.querySelector('[data-draft]')).toBeNull());
  screen.getByTestId('board-view').focus();
  await user.keyboard(UNDO);
  expect(await boardAfter(2)).toEqual(before);
  await waitFor(() => expect(groupNames()).toEqual(before.groups.map(({ label }) => label).sort()));
  await user.keyboard(REDO);
  expect(await boardAfter(3)).toEqual(after);
  await waitFor(() => expect(groupNames()).toEqual(after.groups.map(({ label }) => label).sort()));
  return after;
}

async function expectNothingPosted() {
  await settle();
  expect(posted).toEqual([]);
}

const mintedNode = (place: { lane?: string; group?: string }): BoardOp => ({
  op: 'add-node',
  id: expect.stringMatching(/^n-/) as string,
  label: 'fresh',
  ...place,
});

describe('BoardPane editing groups', () => {
  describe('adding', () => {
    it('adds an empty group in no group: a draft until its name is confirmed', async () => {
      const { user } = await show(PLAIN);
      const tool = screen.getByRole('button', { name: 'Add a group' });
      expect(tool).toHaveAttribute('title', 'Add a group');
      expect(tool.querySelector('svg[data-icon="add-group"]')).not.toBeNull();

      await user.click(tool);

      const input = await screen.findByTestId('board-group-input');
      expect(input).toHaveFocus();
      expect(input).toHaveValue('');
      expect(frame('New group')).toHaveAttribute('data-draft', 'true');
      await expectNothingPosted();

      await user.keyboard('Network{Enter}');

      const { groups } = await boardAfter(1);
      const [{ id }] = groups;
      expect(id).toMatch(/^g-[0-9a-f]{8}$/);
      await waitFor(() => expect(frame('Network')).not.toHaveAttribute('data-draft'));
      expect(nameOf('Network')).toHaveAttribute('data-selected', 'true');
      await writes(user, PLAIN, [{ op: 'add-group', id, label: 'Network' }]);
    });

    it.each(['Network{Escape}', '  {Enter}'])('drops the draft on %j', async (keys) => {
      const { user } = await show(PLAIN);
      await press(user, 'Add a group');
      await screen.findByTestId('board-group-input');

      await user.keyboard(keys);

      await waitFor(() => expect(groupNames()).toEqual([]));
      expect(screen.getByTestId('board-view')).toHaveFocus();
      await expectNothingPosted();
    });

    it('takes the draft away and says why when the group is refused', async () => {
      const { user } = await show(PLAIN);
      server.use(
        http.post('*/api/sessions/:id/board/ops', () =>
          HttpResponse.json(
            { error: 'operation 0: no', code: 'board_ops_refused', kind: 'invalid_id', index: 0 },
            { status: 422 },
          ),
        ),
      );
      await press(user, 'Add a group');
      await screen.findByTestId('board-group-input');
      await user.keyboard('Network{Enter}');

      expect(await screen.findByTestId('board-edit-error')).toHaveTextContent('operation 0: no');
      await waitFor(() => expect(groupNames()).toEqual([]));
    });
  });

  describe('selecting', () => {
    it('selects a group by its name, in place of anything else, and the other way round', async () => {
      const { user } = await show(NETWORK);
      const others = {
        'board-node-toolbar': () => flowNode(node('client')),
        'board-edge-toolbar': () => screen.getAllByTestId('board-edge-label')[0],
        'board-lane-toolbar': () => laneHeader('shop'),
      };
      for (const [toolbar, element] of Object.entries(others)) {
        click(element());
        expect(screen.getByTestId(toolbar)).toBeInTheDocument();

        click(nameOf('vpc'));
        expect(screen.queryByTestId(toolbar)).not.toBeInTheDocument();
        expect(nameOf('vpc')).toHaveAttribute('data-selected', 'true');
        expect(frame('vpc')).toHaveAttribute('data-selected', 'true');
        const own = screen.getByTestId('board-group-toolbar');
        expect(toolbarButtonNames(own)).toEqual(['Add a lane inside', 'Group', 'Discussions', 'Remove']);
        for (const button of within(own).getAllByRole('button')) {
          expect(button).toHaveAttribute('title', button.getAttribute('aria-label'));
        }

        click(element());
        expect(screen.queryByTestId('board-group-toolbar')).not.toBeInTheDocument();
        expect(nameOf('vpc')).not.toHaveAttribute('data-selected');
      }

      click(nameOf('vpc'));
      await user.keyboard('{Escape}');
      expect(nameOf('vpc')).not.toHaveAttribute('data-selected');
      await expectNothingPosted();
    });

    it('lets the pointer through the frame beside the name', async () => {
      await show(NETWORK);
      expect(frame('vpc')).toHaveStyle({ pointerEvents: 'none' });
      expect(nameOf('vpc')).toHaveStyle({ pointerEvents: 'auto' });
      expect(placeOf(nameOf('vpc')).width).toBeLessThan(placeOf(frame('vpc')).width / 2);

      click(nameOf('vpc'));
      click(emptySpace());
      expect(frame('vpc')).not.toHaveAttribute('data-selected');
    });

    it('drops the selection when the agent removes the group', async () => {
      const { queryClient } = await show(NETWORK);
      click(nameOf('office'));
      const next = { ...NETWORK, groups: NETWORK.groups.slice(1) };

      mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
      deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));

      await waitFor(() => expect(groupNames()).toEqual(['subnet', 'vpc']));
      expect(screen.queryByTestId('board-group-toolbar')).not.toBeInTheDocument();
    });
  });

  describe('renaming', () => {
    it('renames by a double-click on the name', async () => {
      const { user } = await show(NETWORK);

      doubleClick(nameOf('subnet'));

      const input = await screen.findByTestId('board-group-input');
      expect(input).toHaveValue('subnet');
      await user.clear(input);
      await user.keyboard('Private{Enter}');

      await writes(user, NETWORK, [{ op: 'set-group', id: 'subnet', label: 'Private' }]);
    });

    it('does not keep the frame marked for a name pointed at when it opened', async () => {
      const { user } = await show(NETWORK);
      fireEvent.mouseEnter(nameOf('subnet'));
      expect(frame('subnet')).toHaveAttribute('data-hovered', 'true');

      // The name gives way to the input under the pointer, so no mouseleave
      // comes for it; the pointer goes elsewhere before the input is closed.
      doubleClick(nameOf('subnet'));
      await screen.findByTestId('board-group-input');
      await user.keyboard('{Escape}');

      expect(screen.queryByTestId('board-group-input')).not.toBeInTheDocument();
      expect(frame('subnet')).not.toHaveAttribute('data-hovered');
      expect(frame('subnet')).not.toHaveClass('delta-board-hovered');
    });

    it('opens the name by Enter; the keys typed in it are its own', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      await user.keyboard('{Enter}');
      const input = await screen.findByTestId('board-group-input');
      expect(screen.queryByTestId('board-group-toolbar')).not.toBeInTheDocument();

      await user.keyboard('{Delete}{Backspace}Cloud{Escape}');

      expect(input).not.toBeInTheDocument();
      expect(nameOf('vpc')).toHaveAttribute('data-selected', 'true');
      for (const keys of ['{Enter}', '{Delete}{Enter}']) {
        await user.keyboard('{Enter}');
        await screen.findByTestId('board-group-input');
        await user.keyboard(keys);
      }
      await expectNothingPosted();
      expect(groupNames()).toEqual(['office', 'subnet', 'vpc']);
    });
  });

  describe('removing', () => {
    it.each([
      ['the button', (user: User) => press(user, 'Remove')],
      ['Delete', (user: User) => user.keyboard('{Delete}')],
      ['Backspace', (user: User) => user.keyboard('{Backspace}')],
    ] as const)('removes the group with %s, and one undo puts all of it back', async (_, remove) => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));

      await remove(user);

      const after = await writes(user, NETWORK, [{ op: 'remove-group', id: 'vpc' }]);
      expect(after.groups).toEqual([
        { id: 'office', label: 'office', group: null },
        { id: 'subnet', label: 'subnet', group: null },
      ]);
      expect(after.lanes.map((lane) => lane.group)).toEqual([null, null, null]);
      expect(after.nodes.map((entry) => entry.id)).toEqual(NETWORK.nodes.map((entry) => entry.id));
      expect(after.nodes.find((entry) => entry.id === 'gate')?.group).toBeNull();
    });

    it('leaves what was in an inner group in the one around it', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('subnet'));
      await user.keyboard('{Delete}');

      const after = await boardAfter(1);
      expect(after.nodes.find((entry) => entry.id === 'api')?.group).toBe('vpc');
      await waitFor(() => expect(groupNames()).toEqual(['office', 'vpc']));
      expect(isInside(flowNode(node('api')), frame('vpc'))).toBe(true);
    });
  });

  describe('what a node is in', () => {
    it('is chosen from the groups as they nest, each with its lanes, the other lanes, and neither', async () => {
      const { user } = await show(NETWORK);
      click(flowNode(node('gate')));

      const menu = await openMenu(user, 'Lane or group');

      expect(itemNames(menu)).toEqual([
        'Group office',
        'Group vpc',
        'Lane shop in vpc',
        'Lane depot in vpc',
        'Group subnet in vpc',
        'Lane bank',
        'No lane or group',
      ]);
      const items = within(menu).getAllByRole('menuitemradio');
      expect(items.map((item) => item.textContent)).toEqual([
        'office',
        'vpc',
        'shop',
        'depot',
        'subnet',
        'bank',
        'No lane or group',
      ]);
      expect(checkedItem(menu)).toBe('Group vpc');
      const glyph = (item: HTMLElement) =>
        item.querySelector('[data-icon="group"], [data-icon="lanes"]')?.getAttribute('data-icon');
      expect(items.map(glyph)).toEqual(['group', 'group', 'lanes', 'lanes', 'group', 'lanes', undefined]);
      const indent = (at: number) =>
        parseInt(items[at].querySelector<HTMLElement>('[style]:not(svg)')?.style.paddingLeft ?? '');
      expect(indent(2)).toBeGreaterThan(indent(1));
      expect(indent(4)).toBe(indent(2));
      expect(indent(5)).toBe(indent(1));
    });

    it('goes from neither to a group, to a lane in a group, and back, with the pointer', async () => {
      const { user } = await show(NETWORK);
      const choose = async (item: string) => {
        click(flowNode(node('client')));
        await user.click(
          within(await openMenu(user, 'Lane or group')).getByRole('menuitemradio', { name: item }),
        );
      };

      await choose('Group subnet in vpc');
      await boardAfter(1);
      await waitFor(() => expect(isInside(flowNode(node('client')), frame('subnet'))).toBe(true));
      await choose('Lane shop in vpc');
      await boardAfter(2);
      await waitFor(() => expect(isInside(flowNode(node('client')), frame('shop'))).toBe(true));
      await choose('No lane or group');

      expect(await boardAfter(3)).toEqual(NETWORK);
      expect(posted).toEqual([
        [{ op: 'set-node', id: 'client', group: 'subnet' }],
        [{ op: 'set-node', id: 'client', lane: 'shop' }],
        [{ op: 'set-node', id: 'client', lane: null }],
      ]);
      await waitFor(() => expect(isInside(flowNode(node('client')), frame('vpc'))).toBe(false));
    });

    it('is chosen with the keyboard, whose keys do not act on the board', async () => {
      const { user } = await show(NETWORK);
      click(flowNode(node('gate')));
      (await screen.findByRole('button', { name: 'Lane or group' })).focus();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('menuitemradio', { name: 'Group vpc' })).toHaveFocus();
      await user.keyboard('{Delete}{ArrowDown}{Enter}');

      await writes(user, NETWORK, [{ op: 'set-node', id: 'gate', lane: 'shop' }]);
    });

    it('leaves a group for neither', async () => {
      const { user } = await show(NETWORK);
      click(flowNode(node('gate')));
      await openMenu(user, 'Lane or group');
      await user.keyboard('{End}{Enter}');

      await writes(user, NETWORK, [{ op: 'set-node', id: 'gate', group: null }]);
    });

    it('changes nothing when the current place is chosen', async () => {
      const { user } = await show(NETWORK);
      for (const [label, current] of [
        ['gate', 'Group vpc'],
        ['pick', 'Lane shop in vpc'],
        ['client', 'No lane or group'],
      ]) {
        click(flowNode(node(label)));
        const menu = await openMenu(user, 'Lane or group');
        expect(checkedItem(menu)).toBe(current);
        await user.click(within(menu).getByRole('menuitemradio', { name: current }));
      }
      await expectNothingPosted();
    });

    it('names only what the board has', async () => {
      const { user } = await show(groupedBoard(['vpc'], [], ['client'], []));
      click(flowNode(node('client')));
      expect(itemNames(await openMenu(user, 'Group'))).toEqual(['Group vpc', 'No group']);
    });
  });

  describe('the group a group is in', () => {
    it('is chosen among the others that are not inside it, and "No group"', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      const menu = await openMenu(user, 'Group');
      expect(itemNames(menu)).toEqual(['Group office', 'No group']);
      expect(checkedItem(menu)).toBe('No group');

      await user.click(within(menu).getByRole('menuitemradio', { name: 'Group office' }));

      await waitFor(() => expect(isInside(frame('vpc'), frame('office'))).toBe(true));
      expect(isInside(frame('subnet'), frame('vpc'))).toBe(true);
      await writes(user, NETWORK, [{ op: 'set-group', id: 'vpc', group: 'office' }]);
    });

    it('is left for none, and choosing it changes nothing', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('subnet'));
      let menu = await openMenu(user, 'Group');
      expect(checkedItem(menu)).toBe('Group vpc');
      await user.click(within(menu).getByRole('menuitemradio', { name: 'Group vpc' }));
      await expectNothingPosted();

      menu = await openMenu(user, 'Group');
      await user.click(within(menu).getByRole('menuitemradio', { name: 'No group' }));

      await writes(user, NETWORK, [{ op: 'set-group', id: 'subnet', group: null }]);
    });

    it('is not offered when there is no other', async () => {
      await show(groupedBoard(['vpc', 'vpc/subnet'], [], ['client'], []));
      click(nameOf('vpc'));
      expect(toolbarButtonNames(screen.getByTestId('board-group-toolbar'))).toEqual([
        'Add a lane inside',
        'Discussions',
        'Remove',
      ]);
    });
  });

  describe('the group a lane is in', () => {
    it('is chosen from the lane’s toolbar, at the right end of the lanes there', async () => {
      const { user } = await show(NETWORK);
      click(laneHeader('bank'));
      const menu = await openMenu(user, 'Group');
      expect(itemNames(menu)).toEqual([
        'Group office',
        'Group vpc',
        'Group subnet in vpc',
        'No group',
      ]);
      await user.click(within(menu).getByRole('menuitemradio', { name: 'Group vpc' }));

      const after = await boardAfter(1);
      expect(posted).toEqual([[{ op: 'set-lane', id: 'bank', group: 'vpc' }]]);
      expect(after.lanes.map((lane) => lane.id)).toEqual(['shop', 'depot', 'bank']);
      await waitFor(() => expect(isInside(frame('bank'), frame('vpc'))).toBe(true));
      expect(laneHeader('bank')).toHaveAttribute('data-selected', 'true');

      await user.keyboard(UNDO);
      expect((await boardAfter(2)).lanes.map((lane) => lane.group)).toEqual(['vpc', 'vpc', null]);
      await waitFor(() => expect(isInside(frame('bank'), frame('vpc'))).toBe(false));
      await user.keyboard(REDO);
      expect(await boardAfter(3)).toEqual(after);
    });

    it('is left for none', async () => {
      const { user } = await show(NETWORK);
      click(laneHeader('depot'));
      await openMenu(user, 'Group');
      await user.keyboard('{End}{Enter}');

      await writes(user, NETWORK, [{ op: 'set-lane', id: 'depot', group: null }]);
    });

    it('is not offered on a board without groups', async () => {
      await show(lanedBoard(['shop'], ['shop/order'], []));
      click(laneHeader('shop'));
      expect(toolbarButtonNames(screen.getByTestId('board-lane-toolbar'))).not.toContain('Group');
    });
  });

  describe('adding a lane', () => {
    it('adds one in the group, at the right end, from its toolbar', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      await press(user, 'Add a lane inside');
      await screen.findByTestId('board-lane-input');
      expect(isInside(frame('New lane'), frame('vpc'))).toBe(true);
      expect(placeOf(frame('New lane')).x).toBeGreaterThan(placeOf(frame('depot')).x);
      await user.keyboard('till{Enter}');

      await writes(user, NETWORK, [
        { op: 'add-lane', id: expect.stringMatching(/^l-/) as string, label: 'till', group: 'vpc' },
      ]);
    });

    it('selects the group again when the lane is dropped', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      await press(user, 'Add a lane inside');
      await screen.findByTestId('board-lane-input');
      await user.keyboard('{Escape}');

      await waitFor(() => expect(nameOf('vpc')).toHaveAttribute('data-selected', 'true'));
      await expectNothingPosted();
    });

    it('adds one in no group from the tool, though a group is selected', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      await press(user, 'Add a lane');
      await screen.findByTestId('board-lane-input');
      await user.keyboard('till{Enter}');

      expect((await boardAfter(1)).lanes.at(-1)).toMatchObject({ label: 'till', group: null });
    });
  });

  describe('adding a node', () => {
    it.each([
      ['gate', { group: 'vpc' }],
      ['pick', { lane: 'shop' }],
      ['client', {}],
    ])('puts one added after %s where that node is', async (from, place) => {
      const { user } = await show(NETWORK);
      click(flowNode(node(from)));
      await press(user, 'Add after');
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');

      await writes(user, NETWORK, [
        mintedNode(place),
        { op: 'add-edge', from, to: expect.stringMatching(/^n-/) as string },
      ]);
    });

    it.each([
      ['a group', 'vpc', { group: 'vpc' }],
      ['an inner group', 'subnet', { group: 'subnet' }],
      ['a lane in a group', 'shop', { lane: 'shop' }],
    ])('puts one added by a double-click in %s there', async (_, container, place) => {
      const { user } = await show(NETWORK);
      // Its bottom left corner has nothing else on it.
      const { x, y, height } = placeOf(frame(container));
      doubleClickAt(x + 2, y + height - 2);
      await screen.findByTestId('board-label-input');
      expect(isInside(flowNode(screen.getByTestId('board-label-input')), frame(container))).toBe(true);
      await user.keyboard('fresh{Enter}');

      await writes(user, NETWORK, [mintedNode(place)]);
    });

    it('puts one added outside every frame, or by the tool, in neither', async () => {
      const { user } = await show(NETWORK);
      const { x, y } = placeOf(frame('vpc'));
      doubleClickAt(x - 2, y - 2);
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');
      await boardAfter(1);
      await waitFor(() => expect(document.querySelector('[data-draft]')).toBeNull());

      click(nameOf('vpc'));
      await press(user, 'Add a node (or double-click empty space)');
      await screen.findByTestId('board-label-input');
      await user.keyboard('fresh{Enter}');
      await boardAfter(2);
      expect(posted).toEqual([[mintedNode({})], [mintedNode({})]]);
    });

    it('puts it in neither when the group goes while it is named', async () => {
      const { user, queryClient } = await show(NETWORK);
      const { x, y, height } = placeOf(frame('subnet'));
      doubleClickAt(x + 2, y + height - 2);
      await screen.findByTestId('board-label-input');
      const next: Board = {
        ...NETWORK,
        groups: NETWORK.groups.filter(({ id }) => id !== 'subnet'),
        nodes: NETWORK.nodes.map((entry) =>
          entry.group === 'subnet' ? { ...entry, group: 'vpc' } : entry,
        ),
      };
      mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: next }]);
      deliverBoardChanged(queryClient, PATH, mockBoardRevision(next));
      await waitFor(() => expect(groupNames()).toEqual(['office', 'vpc']));

      await user.keyboard('fresh{Enter}');

      await boardAfter(1);
      expect(posted).toEqual([[mintedNode({})]]);
    });
  });

  describe('comments', () => {
    const drawer = () => screen.getByTestId('board-comment-drawer');
    const badge = (group: string) =>
      document.querySelector<HTMLElement>(
        `[data-testid="board-comment-badge"][data-group="${group}"]`,
      );
    const AT = '2026-12-26T00:00:00Z';
    const discussionOn = (id: string) => ({
      id: `t-${id}`,
      target: { kind: 'group' as const, id },
      started_at: AT,
      comments: [{ author: 'agent' as const, written_at: AT, body: `About ${id}` }],
      personRead: 0,
    });

    it('starts a discussion on a group, whose badge then opens and closes the drawer', async () => {
      const { user } = await show(NETWORK);
      click(nameOf('vpc'));
      await press(user, 'Discussions');
      expect(within(drawer()).getByRole('heading')).toHaveAccessibleName('Group vpc');
      expect(nameOf('vpc')).toHaveAttribute('data-discussions-open', 'true');
      expect(nameOf('vpc')).toHaveAttribute('data-selected', 'true');
      expect(badge('vpc')).toHaveAccessibleName('No comments yet');
      // Pointed at, its frame keeps the darker mark rather than the light one.
      fireEvent.mouseEnter(nameOf('vpc'));
      expect(frame('vpc')).toHaveClass('delta-board-discussions-open');
      expect(frame('vpc')).not.toHaveClass('delta-board-hovered');
      expect(frame('vpc')).not.toHaveAttribute('data-hovered');
      fireEvent.mouseLeave(nameOf('vpc'));

      await user.type(
        screen.getByTestId('board-comment-input'),
        'One per region?{Control>}{Enter}{/Control}',
      );
      await waitFor(() => expect(badge('vpc')).toHaveAttribute('data-state', 'awaiting'));
      expect(await within(drawer()).findByText('One per region?')).toBeInTheDocument();

      await user.click(badge('vpc') as HTMLElement);
      expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
      expect(nameOf('vpc')).not.toHaveAttribute('data-selected');

      // Left open, it is open again after a reload.
      await user.click(badge('vpc') as HTMLElement);
      cleanup();
      reloadKeptViews();
      renderPane();
      await waitFor(() => node('client'));
      expect(within(drawer()).getByRole('heading')).toHaveAccessibleName('Group vpc');
    });

    it('draws the badge at the frame’s top right corner, an outer one over an inner one', async () => {
      mockApi.setBoardComments(NETWORK.id, [discussionOn('subnet'), discussionOn('vpc')]);
      await show(NETWORK);
      await waitFor(() => expect(badge('vpc')).not.toBeNull());

      const { x, y, width } = placeOf(frame('vpc'));
      const at = placeOf(badge('vpc') as HTMLElement);
      expect(at.x + at.width).toBe(x + width);
      expect(at.y).toBeLessThan(y);
      expect(at.y + at.height).toBeGreaterThan(y);
      expect(
        (badge('subnet') as HTMLElement).compareDocumentPosition(badge('vpc') as HTMLElement),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('marks the frame whose badge is pointed at', async () => {
      mockApi.setBoardComments(NETWORK.id, [discussionOn('subnet'), discussionOn('vpc')]);
      await show(NETWORK);
      await waitFor(() => expect(badge('subnet')).not.toBeNull());

      fireEvent.mouseEnter(badge('subnet') as HTMLElement);
      expect(frame('subnet')).toHaveAttribute('data-hovered', 'true');
      expect(frame('vpc')).not.toHaveAttribute('data-hovered');
      fireEvent.mouseLeave(badge('subnet') as HTMLElement);
      expect(frame('subnet')).not.toHaveAttribute('data-hovered');
    });

    it('takes the discussions away with a removed group, and brings them back with it', async () => {
      mockApi.setBoardComments(NETWORK.id, [discussionOn('vpc')]);
      const { user } = await show(NETWORK);
      await waitFor(() => expect(badge('vpc')).not.toBeNull());
      await user.click(badge('vpc') as HTMLElement);
      expect(await within(drawer()).findByText('About vpc')).toBeInTheDocument();
      click(nameOf('vpc'));
      await user.keyboard('{Delete}');
      await waitFor(() => expect(badge('vpc')).toBeNull());
      expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();

      await user.keyboard(UNDO);
      await waitFor(() => expect(badge('vpc')).toHaveAccessibleName(/^1 comment/));
    });

    it('is opened from the link to a comment the agent wrote on it', async () => {
      mockApi.setBoardComments(NETWORK.id, [discussionOn('subnet')]);
      const [mark] = boardCommentMarks(
        { type: 'tool_use', id: 'tu', name: 'Bash', input: { command: 'delta-board comment …' } },
        {
          type: 'tool_result',
          tool_use_id: 'tu',
          is_error: false,
          content: `started discussion t-subnet on group subnet "subnet"\nboard: ${PATH}\ncomment 1: About subnet`,
        },
      );
      const { user } = await show(NETWORK);
      render(<BoardCommentChip sessionId={SESSION_ID} mark={mark} />);

      await act(() => user.click(screen.getByRole('button', { name: /^Show on the board/ })));

      expect(within(drawer()).getByRole('heading')).toHaveAccessibleName('Group subnet');
      await waitFor(() =>
        expect(within(drawer()).getByTestId('board-comment')).toHaveAttribute('data-revealed'),
      );
    });
  });
});
