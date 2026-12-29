import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { QueryClient } from '@tanstack/react-query';
import {
  SESSION_ID,
  createMockApi,
  mockBoardRevision,
  type MockCommentThread,
} from '@delta/api-mocks';
import type { SessionCommentThread } from '@delta/wire-gen';
import { applySessionEvent } from '../../data/applySessionEvent';
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  deliverBoardChanged,
  doubleClick,
  quickDoubleClick,
  drawingReady,
  emptySpace,
  flowNode,
  node,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { MIN_DRAWER_HEIGHT, MIN_DRAWING_HEIGHT } from './BoardCommentDrawer';
import { openBoardComments, useCommentsRequestStore } from './openBoardComments';
import { forgetPersonRevisions } from './personRevisions';
import { MARK_MS } from './useChangeMarks';
import { forgetKeptReplies } from './keptReplies';
import { forgetKeptViews, reloadKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Commenting on a board's nodes, edges and lanes in the pane, against the mock
 * backend: the badges and their states, opening and closing the comment
 * drawer, writing in it, marking threads read, the keys that stay in it, and
 * comments arriving on `board_comments_changed`.
 */

const PATH = 'flow.board.json';
const BOARD_ID = 'b-1';
const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);
/** The board batches the pane posted, in order. */
const posted = recordBoardOps(server);

/** A comment-thread request the pane made: its method, the route's tail, its body. */
interface ThreadRequest {
  method: string;
  route: string;
  body: unknown;
}
const threadRequests: ThreadRequest[] = [];
server.events.on('request:start', ({ request }) => {
  const { pathname } = new URL(request.url);
  const at = pathname.indexOf('/board/threads');
  if (at === -1 || request.method !== 'POST') {
    return;
  }
  const route = pathname.slice(at + '/board/'.length);
  void request
    .clone()
    .text()
    .then((text) =>
      threadRequests.push({
        method: request.method,
        route,
        body: text === '' ? null : JSON.parse(text),
      }),
    );
});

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
  posted.length = 0;
  threadRequests.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetPersonRevisions();
  useCommentsRequestStore.setState({ request: null });
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

const AT = '2026-12-20T02:00:00Z';

/**
 * The threads the board starts with: one on Start with an agent's reply the
 * person has not read, one on Middle read through, and one on the arrow from
 * Middle to End awaiting the agent's reply.
 */
function threads(): MockCommentThread[] {
  return [
    {
      id: 't-start',
      target: { kind: 'node', id: 'n0' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Why start here?' },
        { author: 'agent', written_at: AT, body: 'It is the entry point.' },
      ],
      personRead: 1,
    },
    {
      id: 't-middle',
      target: { kind: 'node', id: 'n1' },
      started_at: AT,
      comments: [
        { author: 'person', written_at: AT, body: 'Rename this?' },
        { author: 'agent', written_at: AT, body: 'Done.' },
      ],
      personRead: 2,
    },
    {
      id: 't-arrow',
      target: { kind: 'edge', id: 'e1' },
      started_at: AT,
      comments: [{ author: 'person', written_at: AT, body: 'Is this arrow right?' }],
      personRead: 1,
    },
  ];
}

/** Show Start → Middle → End with {@link threads} and wait for it to be drawn. */
async function showBoard(): Promise<QueryClient> {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
  ]);
  mockApi.setBoardComments(BOARD_ID, threads());
  const queryClient = renderPane();
  await screen.findByText('Start');
  await drawingReady();
  await waitFor(() => expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(3));
  return queryClient;
}

/** The comment badge on the node labelled `label`, if it has one. */
function nodeBadge(label: string): HTMLElement | null {
  return within(node(label)).queryByTestId('board-comment-badge');
}

/** The comment badge of the edge `id`, if it has one. */
function edgeBadge(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-testid="board-comment-badge"][data-edge="${id}"]`,
  );
}

function drawer(): HTMLElement {
  return screen.getByTestId('board-comment-drawer');
}

/** What the drawer says it is about. */
function target(): HTMLElement {
  return within(drawer()).getByTestId('board-comment-target');
}

/** Show a board of two lanes, `Frontend` holding `Start` and `Backend` holding `Middle`. */
async function showLanes() {
  const lanes = [
    { id: 'front', label: 'Frontend', group: null },
    { id: 'back', label: 'Backend', group: null },
  ];
  const flow = board(BOARD_ID, 'Flow', ['Start', 'Middle']);
  const nodes = flow.nodes.map((entry, index) => ({ ...entry, lane: lanes[index].id }));
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: { ...flow, lanes, nodes } }]);
  mockApi.setBoardComments(BOARD_ID, []);
  renderPane();
  await screen.findByText('Start');
  await drawingReady();
}

function commentInput(): HTMLTextAreaElement {
  return screen.getByTestId('board-comment-input') as HTMLTextAreaElement;
}

/** The comments the drawer shows, as `author: body`, in order. */
function shownComments(): string[] {
  return within(drawer())
    .queryAllByTestId('board-comment')
    .map(
      (element) =>
        `${element.getAttribute('data-author')}: ${element.querySelector('[data-comment-body]')?.textContent}`,
    );
}

describe('BoardPane comments', () => {
  it('opens the drawer on what is asked for from outside, before or after the pane shows', async () => {
    // Asked for while the pane is closed: it opens, and takes the request.
    useNavStore.setState({ boardOpenBySession: {} });
    openBoardComments(SESSION_ID, PATH, { kind: 'node', id: 'n1' });
    expect(useNavStore.getState().boardOpenBySession[SESSION_ID]).toBe(true);
    await showBoard();
    await waitFor(() => expect(shownComments()).toEqual(['person: Rename this?', 'agent: Done.']));
    expect(useCommentsRequestStore.getState().request).toBeNull();

    act(() => openBoardComments(SESSION_ID, PATH, { kind: 'edge', id: 'e1' }));
    await waitFor(() => expect(shownComments()).toEqual(['person: Is this arrow right?']));
  });

  it('marks the comment asked for, and again when it is asked for again', async () => {
    await showBoard();
    const ask = () =>
      act(() =>
        openBoardComments(
          SESSION_ID,
          PATH,
          { kind: 'node', id: 'n0' },
          { threadId: 't-start', index: 0 },
        ),
      );
    const marked = () =>
      within(drawer())
        .getAllByTestId('board-comment')
        .map((comment) => comment.hasAttribute('data-revealed'));
    ask();
    await waitFor(() => expect(marked()).toEqual([true, false]));
    await waitFor(() => expect(marked()).toEqual([false, false]), { timeout: MARK_MS + 1_000 });
    ask();
    await waitFor(() => expect(marked()).toEqual([true, false]));
  });

  it('opens the drawer as it was left after a reload, without taking the focus', async () => {
    await showBoard();
    await userEvent.click(nodeBadge('Start') as HTMLElement);
    expect(commentInput()).toHaveFocus();

    cleanup();
    reloadKeptViews();
    await showBoard();
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Start');
    expect(commentInput()).not.toHaveFocus();

    await userEvent.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
    cleanup();
    reloadKeptViews();
    await showBoard();
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
  });

  it('keeps the height its edge is dragged to for the whole board, until a double-click', async () => {
    await showBoard();
    await userEvent.click(nodeBadge('Start') as HTMLElement);
    const edge = () => within(drawer()).getByRole('separator', { name: 'Resize comments' });
    expect(drawer().style.height).toBe('');

    // jsdom lays nothing out: the drawer's bottom is at 0, its column 600 tall.
    Object.defineProperty(drawer().parentElement!, 'clientHeight', { value: 600 });
    edge().setPointerCapture = () => {};
    edge().releasePointerCapture = () => {};
    const dragTo = (height: number) => {
      fireEvent.pointerDown(edge(), { button: 0 });
      fireEvent.pointerMove(edge(), { clientY: -height });
      fireEvent.pointerUp(edge());
    };
    dragTo(250);
    expect(drawer().style.height).toBe('250px');
    dragTo(1_000);
    expect(drawer().style.height).toBe(`${600 - MIN_DRAWING_HEIGHT}px`);
    dragTo(10);
    expect(drawer().style.height).toBe(`${MIN_DRAWER_HEIGHT}px`);

    // On another node, and after closing it and reloading.
    await userEvent.click(nodeBadge('Middle') as HTMLElement);
    expect(drawer().style.height).toBe(`${MIN_DRAWER_HEIGHT}px`);
    await userEvent.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
    cleanup();
    reloadKeptViews();
    await showBoard();
    await userEvent.click(nodeBadge('Start') as HTMLElement);
    expect(drawer().style.height).toBe(`${MIN_DRAWER_HEIGHT}px`);

    fireEvent.doubleClick(edge());
    expect(drawer().style.height).toBe('');
  });

  it('does not mark the comment asked for again on coming back from another board', async () => {
    mockApi.setBoardFiles(SESSION_ID, [
      { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle', 'End']) },
      { path: 'other.board.json', board: board('b-other', 'Other', ['Elsewhere']) },
    ]);
    mockApi.setBoardComments(BOARD_ID, threads());
    renderPane();
    await screen.findByText('Start');
    act(() =>
      openBoardComments(
        SESSION_ID,
        PATH,
        { kind: 'node', id: 'n0' },
        { threadId: 't-start', index: 1 },
      ),
    );
    await waitFor(() =>
      expect(within(drawer()).getAllByTestId('board-comment')[1]).toHaveAttribute('data-revealed'),
    );

    await userEvent.click(screen.getByRole('tab', { name: 'Other' }));
    await screen.findByText('Elsewhere');
    await userEvent.click(screen.getByRole('tab', { name: 'Flow' }));
    // By the node: the drawer, back too, also says "Start".
    await waitFor(() => node('Start'));
    for (const comment of await within(drawer()).findAllByTestId('board-comment')) {
      expect(comment).not.toHaveAttribute('data-revealed');
    }
  });

  it('shows the board alone when what is asked for is no longer on it', async () => {
    openBoardComments(SESSION_ID, PATH, { kind: 'node', id: 'gone' });
    await showBoard();
    await waitFor(() => expect(useCommentsRequestStore.getState().request).toBeNull());
    expect(screen.queryByTestId('board-comment-drawer')).toBeNull();
  });

  it('badges nodes and edges with a thread icon in the state of their threads, the count in its name', async () => {
    await showBoard();

    const start = nodeBadge('Start') as HTMLElement;
    expect(start).toHaveAttribute('data-state', 'unread');
    expect(start).toHaveAccessibleName('2 comments, with an unread reply from the agent');
    expect(start).toHaveAttribute('title', '2 comments, with an unread reply from the agent');
    const middle = nodeBadge('Middle') as HTMLElement;
    expect(middle).toHaveAttribute('data-state', 'read');
    expect(middle).toHaveAccessibleName('2 comments');
    expect(middle).toHaveAttribute('title', '2 comments');
    expect(nodeBadge('End')).toBeNull();
    const arrow = edgeBadge('e1') as HTMLElement;
    expect(arrow).toHaveAttribute('data-state', 'awaiting');
    expect(arrow).toHaveAccessibleName("1 comment, awaiting the agent's reply");
    expect(arrow).toHaveAttribute('title', "1 comment, awaiting the agent's reply");
    expect(edgeBadge('e0')).toBeNull();
    // An icon, not a number; none is open while the drawer is closed.
    for (const badge of [start, middle, arrow]) {
      expect(badge).toHaveTextContent(/^$/);
      expect(badge.querySelector('svg[data-icon="thread"]')).not.toBeNull();
      expect(badge).not.toHaveAttribute('data-open');
    }
  });

  it('selects the item a badge opens the drawer on, and marks its badge', async () => {
    await showBoard();
    const user = userEvent.setup();

    await user.click(nodeBadge('Start') as HTMLElement);
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Start');
    expect(nodeBadge('Start')).toHaveAttribute('data-open', 'true');
    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByRole('button', { name: 'Threads' })).toBeInTheDocument();

    click(flowNode(node('Middle')));

    // The drawer goes to Middle with the selection, without closing in between.
    expect(drawer()).toBeInTheDocument();
    await waitFor(() => expect(target()).toHaveTextContent('Middle'));
    expect(node('Middle')).toHaveAttribute('data-selected', 'true');
    expect(node('Start')).not.toHaveAttribute('data-selected');
    expect(nodeBadge('Middle')).toHaveAttribute('data-open', 'true');
    expect(nodeBadge('Start')).not.toHaveAttribute('data-open');
    expect(
      screen.getAllByTestId('board-node').filter((element) => element.hasAttribute('data-selected')),
    ).toHaveLength(1);

    // An open badge keeps the colour of its state: open and awaiting together.
    await user.click(edgeBadge('e1') as HTMLElement);
    expect(edgeBadge('e1')).toHaveAttribute('data-open', 'true');
    expect(edgeBadge('e1')).toHaveAttribute('data-state', 'awaiting');
    expect(nodeBadge('Middle')).not.toHaveAttribute('data-open');
    expect(node('Middle')).not.toHaveAttribute('data-selected');
  });

  it('opens the comments of what is clicked, and closes them on empty space', async () => {
    await showBoard();

    click(flowNode(node('Start')));
    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    expect(target()).toHaveTextContent('Start');
    // The keys still act on the drawing.
    expect(screen.getByTestId('board-view')).toHaveFocus();

    // An arrow by its label, one with no thread yet.
    click(screen.getByTestId('board-edge-label'));
    await waitFor(() => expect(target()).toHaveTextContent('Start → Middle'));

    click(emptySpace());
    await waitFor(() =>
      expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId('board-edge-toolbar')).not.toBeInTheDocument();
  });

  it('edits by a double-click only what was selected before it', async () => {
    await showBoard();

    // The first click selects the node, so the double-click does no more.
    quickDoubleClick(flowNode(node('End')));
    expect(node('End')).toHaveAttribute('data-selected', 'true');
    expect(target()).toHaveTextContent('End');
    expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();

    quickDoubleClick(flowNode(node('End')));
    expect(await screen.findByTestId('board-label-input')).toHaveValue('End');
    expect(target()).toHaveTextContent('End');
  });

  it('ignores the second click of a double-click when the drawing has moved from under it', async () => {
    await showBoard();
    const nodes = screen.getAllByTestId('board-node').length;

    fireEvent.click(flowNode(node('End')), { detail: 1 });
    fireEvent.click(emptySpace(), { detail: 2 });
    fireEvent.doubleClick(emptySpace(), { detail: 2 });

    expect(node('End')).toHaveAttribute('data-selected', 'true');
    expect(target()).toHaveTextContent('End');
    expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('board-node')).toHaveLength(nodes);
  });

  it('clears the selection when the drawer is closed, and a double-click then only selects', async () => {
    await showBoard();
    const user = userEvent.setup();

    click(flowNode(node('Start')));
    await screen.findByTestId('board-comment-drawer');
    await user.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    expect(node('Start')).not.toHaveAttribute('data-selected');
    expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('board-view')).toHaveFocus();

    quickDoubleClick(flowNode(node('Start')));
    expect(target()).toHaveTextContent('Start');
    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    expect(screen.queryByTestId('board-label-input')).not.toBeInTheDocument();
  });

  it('keeps a comment being written when another item is clicked', async () => {
    await showBoard();
    const user = userEvent.setup();

    await user.click(nodeBadge('Start') as HTMLElement);
    await user.type(commentInput(), 'Half a thought');
    click(flowNode(node('Middle')));
    await waitFor(() => expect(target()).toHaveTextContent('Middle'));
    expect(commentInput()).toHaveValue('');

    click(emptySpace());
    await user.click(nodeBadge('Start') as HTMLElement);
    expect(commentInput()).toHaveValue('Half a thought');

    // Once sent, it is not kept.
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(commentInput()).toHaveValue(''));
    await user.click(nodeBadge('Middle') as HTMLElement);
    await user.click(nodeBadge('Start') as HTMLElement);
    expect(commentInput()).toHaveValue('');
  });

  it('shows an open badge on a node or an arrow with no thread while the drawer is open on it', async () => {
    await showBoard();
    const user = userEvent.setup();

    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    const nodeOpen = nodeBadge('End') as HTMLElement;
    expect(nodeOpen).toHaveAttribute('data-open', 'true');
    expect(nodeOpen).toHaveAccessibleName('No comments yet');
    expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(4);

    await user.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    expect(nodeBadge('End')).toBeNull();
    expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(3);

    click(screen.getByTestId('board-edge-label'));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Start → Middle');
    expect(edgeBadge('e0')).toHaveAttribute('data-open', 'true');
    expect(edgeBadge('e0')).toHaveAccessibleName('No comments yet');

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    expect(edgeBadge('e0')).toBeNull();
    expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(3);
  });

  it('names what the drawer is about beside the thread icon, saying node or arrow to assistive technology only', async () => {
    await showBoard();
    const user = userEvent.setup();

    await user.click(nodeBadge('Start') as HTMLElement);
    let heading = within(drawer()).getByRole('heading');
    expect(heading).toHaveAccessibleName('Node Start');
    expect(heading.querySelector('svg[data-icon="thread"]')).not.toBeNull();
    expect(within(heading).getByText('Node')).toHaveClass('sr-only');

    await user.click(edgeBadge('e1') as HTMLElement);
    heading = within(drawer()).getByRole('heading');
    expect(heading).toHaveAccessibleName('Arrow Middle → End');
    expect(within(heading).getByText('Arrow')).toHaveClass('sr-only');
  });

  it('opens a lane’s comments when its name is clicked, and closes them as a node’s', async () => {
    await showLanes();
    const user = userEvent.setup();
    const lane = () => screen.getByRole('group', { name: 'Backend' });
    const header = () => within(lane()).getByTestId('board-lane-header');
    const drawerShown = () => screen.queryByTestId('board-comment-drawer');

    click(header());
    expect(lane()).toHaveAttribute('data-selected', 'true');
    expect(target()).toHaveTextContent('Backend');
    expect(screen.getByTestId('board-view')).toHaveFocus();

    // The `×` closes the drawer and clears the selection.
    await user.click(within(drawer()).getByRole('button', { name: 'Close comments' }));
    expect(drawerShown()).not.toBeInTheDocument();
    expect(lane()).not.toHaveAttribute('data-selected');

    // Threads puts the focus in the input, and Escape there does as the `×`.
    click(header());
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    expect(target()).toHaveTextContent('Backend');
    expect(commentInput()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(drawerShown()).not.toBeInTheDocument();
    expect(lane()).not.toHaveAttribute('data-selected');

    // So does empty space.
    click(header());
    expect(drawerShown()).toBeInTheDocument();
    click(emptySpace());
    await waitFor(() => expect(drawerShown()).not.toBeInTheDocument());
    expect(lane()).not.toHaveAttribute('data-selected');
  });

  it('starts a thread on a lane, whose badge then opens and closes the drawer', async () => {
    await showLanes();
    const user = userEvent.setup();
    const lane = () => screen.getByRole('group', { name: 'Backend' });
    const header = () => within(lane()).getByTestId('board-lane-header');
    const badge = () => within(lane()).queryByTestId('board-comment-badge');

    click(header());
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    expect(within(drawer()).getByRole('heading')).toHaveAccessibleName('Lane Backend');
    // The band is marked, as a group's frame is.
    expect(lane()).toHaveAttribute('data-threads-open', 'true');
    expect(lane()).toHaveAttribute('data-selected', 'true');
    expect(badge()).toHaveAccessibleName('No comments yet');
    // Pointed at, it keeps the darker mark rather than the light one.
    fireEvent.mouseEnter(header());
    expect(lane()).toHaveClass('delta-board-threads-open');
    expect(lane()).not.toHaveClass('delta-board-hovered');
    expect(lane()).not.toHaveAttribute('data-hovered');
    fireEvent.mouseLeave(header());

    await user.type(commentInput(), 'Who owns this?{Control>}{Enter}{/Control}');
    await waitFor(() => expect(shownComments()).toEqual(['person: Who owns this?']));
    await waitFor(() =>
      expect(threadRequests[0]).toEqual({
        method: 'POST',
        route: 'threads',
        body: { target: { kind: 'lane', id: 'back' }, body: 'Who owns this?' },
      }),
    );
    await waitFor(() => expect(badge()).toHaveAttribute('data-state', 'awaiting'));

    // Closed by its badge, the drawer takes the lane's selection with it.
    await user.click(badge() as HTMLElement);
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    expect(lane()).not.toHaveAttribute('data-selected');
    expect(screen.getAllByTestId('board-comment-badge')).toHaveLength(1);
    // The pointer is still on the badge, which marks the band as its header does.
    expect(lane()).toHaveAttribute('data-hovered', 'true');
    await user.unhover(badge() as HTMLElement);
    expect(lane()).not.toHaveAttribute('data-hovered');

    // Left open, it is open again after a reload.
    await user.click(badge() as HTMLElement);
    cleanup();
    reloadKeptViews();
    renderPane();
    await screen.findByText('Start');
    await drawingReady();
    expect(within(drawer()).getByRole('heading')).toHaveAccessibleName('Lane Backend');
  });

  it('marks the arrow or the lane whose badge is pointed at, as pointing at it does', async () => {
    await showBoard();
    const arrow = (id: string) =>
      document.querySelector(`[data-testid="board-edge-arrow"][data-edge="${id}"]`);
    fireEvent.mouseEnter(edgeBadge('e1') as HTMLElement);
    expect(arrow('e1')).toHaveAttribute('data-hovered', 'true');
    expect(arrow('e0')).not.toHaveAttribute('data-hovered');
    fireEvent.mouseLeave(edgeBadge('e1') as HTMLElement);
    expect(arrow('e1')).not.toHaveAttribute('data-hovered');
    cleanup();

    await showLanes();
    const user = userEvent.setup();
    const lane = () => screen.getByRole('group', { name: 'Backend' });
    const badge = () => within(lane()).queryByTestId('board-comment-badge');
    click(within(lane()).getByTestId('board-lane-header'));
    // Its badge has no thread: it goes with the drawer, from under the pointer.
    await user.click(badge() as HTMLElement);
    expect(badge()).not.toBeInTheDocument();
    expect(lane()).not.toHaveAttribute('data-hovered');
  });

  it('keeps the toolbar away when a badge is clicked, until its item is', async () => {
    await showBoard();
    const user = userEvent.setup();
    const toolbar = (kind: string) => screen.getByTestId(`board-${kind}-toolbar`);

    await user.click(nodeBadge('Start') as HTMLElement);
    expect(node('Start')).toHaveAttribute('data-selected', 'true');
    expect(toolbar('node')).toHaveAttribute('data-away', 'true');
    await user.hover(node('Start'));
    expect(toolbar('node')).toHaveAttribute('data-away', 'true');
    click(flowNode(node('Start')));
    expect(toolbar('node')).not.toHaveAttribute('data-away');

    await user.click(edgeBadge('e1') as HTMLElement);
    expect(toolbar('edge')).toHaveAttribute('data-away', 'true');
    // Another item, clicked itself, shows its own at once.
    click(flowNode(node('End')));
    expect(toolbar('node')).not.toHaveAttribute('data-away');
  });

  it('opens the drawer on the selected node with Threads, and on a badge; Esc closes it', async () => {
    await showBoard();
    const user = userEvent.setup();

    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));

    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('End');
    expect(commentInput()).toHaveFocus();
    expect(node('End')).toHaveAttribute('data-selected', 'true');
    expect(node('End')).toHaveAttribute('data-threads-open', 'true');
    // The drawing stays in view above the drawer.
    expect(screen.getByTestId('board-view')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    expect(screen.getByTestId('board-view')).toHaveFocus();

    // A badge opens the drawer on its edge, and selects it.
    click(flowNode(node('End')));
    await user.click(edgeBadge('e1') as HTMLElement);
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Middle → End');
    expect(await within(drawer()).findByText('Is this arrow right?')).toBeInTheDocument();
    expect(
      document.querySelector('[data-testid="board-edge-arrow"][data-edge="e1"]'),
    ).toHaveAttribute('data-selected', 'true');
    expect(node('End')).not.toHaveAttribute('data-selected');

    // Esc on the drawing closes it too.
    click(flowNode(node('Start')));
    expect(drawer()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
  });

  it('closes the drawer by the badge of what it is open on, and moves it by another', async () => {
    await showBoard();
    const user = userEvent.setup();

    await user.click(edgeBadge('e1') as HTMLElement);
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Middle → End');
    await user.click(nodeBadge('Start') as HTMLElement);
    expect(within(drawer()).getByTestId('board-comment-target')).toHaveTextContent('Start');

    await user.click(nodeBadge('Start') as HTMLElement);

    expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument();
    // The focus stays in the drawing, on the badge pressed, so its keys work.
    expect(screen.getByTestId('board-view')).toContainElement(document.activeElement as HTMLElement);
  });

  it('starts a thread on a target with none, then replies in it; Ctrl+Enter sends, Enter adds a line', async () => {
    await showBoard();
    const user = userEvent.setup();
    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    expect(within(drawer()).getByText(/No comments yet/)).toBeInTheDocument();

    await user.keyboard('Is this the end?{Enter}Or a pause?');
    expect(commentInput()).toHaveValue('Is this the end?\nOr a pause?');
    expect(threadRequests).toEqual([]);
    // Ctrl+Enter while an input method is composing does not send.
    fireEvent.keyDown(commentInput(), { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(threadRequests).toEqual([]);
    await user.keyboard('{Control>}{Enter}{/Control}');

    await waitFor(() => expect(threadRequests).toHaveLength(1));
    expect(threadRequests[0]).toEqual({
      method: 'POST',
      route: 'threads',
      body: { target: { kind: 'node', id: 'n2' }, body: 'Is this the end?\nOr a pause?' },
    });
    await waitFor(() => expect(shownComments()).toEqual(['person: Is this the end?\nOr a pause?']));
    // A send that told the agent says nothing over the input, and marks the
    // comment instead, left of its time.
    expect(screen.queryByTestId('board-comment-outcome')).not.toBeInTheDocument();
    expect(
      await within(drawer()).findByRole('img', { name: 'The agent was notified.' }),
    ).toHaveAttribute('data-mark', 'notified');
    expect(commentInput()).toHaveValue('');
    await waitFor(() =>
      expect(nodeBadge('End')).toHaveAccessibleName("1 comment, awaiting the agent's reply"),
    );
    expect(nodeBadge('End')).toHaveAttribute('data-state', 'awaiting');

    await user.keyboard('Never mind.{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(threadRequests).toHaveLength(2));
    expect(threadRequests[1].route).toMatch(/^threads\/t-mock[0-9a-f]+\/comments$/);
    expect(threadRequests[1].body).toEqual({ body: 'Never mind.' });
    await waitFor(() =>
      expect(shownComments()).toEqual([
        'person: Is this the end?\nOr a pause?',
        'person: Never mind.',
      ]),
    );
    // Only the newest comment, the one awaiting the reply, is marked.
    await waitFor(() =>
      expect(
        within(drawer())
          .getAllByTestId('board-comment')
          .map((comment) => comment.querySelector('[data-mark]')?.getAttribute('data-mark') ?? null),
      ).toEqual([null, 'notified']),
    );
  });

  it('sends with the button too, which needs a text, and keeps the focus in the input', async () => {
    await showBoard();
    const user = userEvent.setup();
    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    expect(within(drawer()).getByRole('button', { name: 'Post comment' })).toBeDisabled();
    await user.keyboard(' ');
    expect(within(drawer()).getByRole('button', { name: 'Post comment' })).toBeDisabled();

    await user.keyboard('Is this the end?');
    await user.click(within(drawer()).getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(shownComments()).toEqual(['person: Is this the end?']));
    expect(threadRequests).toHaveLength(1);
    expect(commentInput()).toHaveValue('');
    expect(commentInput()).toHaveFocus();
    expect(within(drawer()).getByRole('button', { name: 'Post reply' })).toBeDisabled();
  });

  it('replies in the open thread, and says when the agent was not notified and why', async () => {
    await showBoard();
    const user = userEvent.setup();
    server.use(
      http.post('*/api/sessions/:id/board/threads/:threadId/comments', async ({ request }) => {
        const { body } = (await request.json()) as { body: string };
        const answer: SessionCommentThread = {
          id: 't-arrow',
          target: {
            kind: 'edge',
            edge: {
              id: 'e1',
              from: { id: 'n1', label: 'Middle' },
              to: { id: 'n2', label: 'End' },
              label: null,
            },
          },
          started_at: AT,
          awaiting_reply: true,
          comments: [
            { author: 'person', written_at: AT, body: 'Is this arrow right?' },
            { author: 'person', written_at: AT, body },
          ],
          agent_notice: { status: 'not_sent', reason: 'session cannot be resumed' },
        };
        return HttpResponse.json(answer);
      }),
    );
    await user.click(edgeBadge('e1') as HTMLElement);
    await within(drawer()).findByText('Is this arrow right?');

    await user.type(commentInput(), 'Anyone?{Control>}{Enter}{/Control}');

    await waitFor(() => expect(threadRequests).toHaveLength(1));
    expect(threadRequests[0]).toMatchObject({
      route: 'threads/t-arrow/comments',
      body: { body: 'Anyone?' },
    });
    const outcome = await screen.findByTestId('board-comment-outcome');
    expect(outcome).toHaveTextContent('The agent was not notified: session cannot be resumed');
    expect(outcome).toHaveAttribute('data-outcome', 'not-notified');
  });

  it('says that what was commented on is gone, and keeps the text', async () => {
    await showBoard();
    const user = userEvent.setup();
    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    // Removed on the server; the pane has not heard of it yet.
    mockApi.setBoardFiles(SESSION_ID, [
      { path: PATH, board: board(BOARD_ID, 'Flow', ['Start', 'Middle']) },
    ]);
    await user.type(commentInput(), 'Is this the end?{Control>}{Enter}{/Control}');
    const outcome = await screen.findByTestId('board-comment-outcome');
    expect(outcome).toHaveTextContent(
      'This node is no longer on the board, so your comment was not sent.',
    );
    expect(commentInput()).toHaveValue('Is this the end?');
  });

  it('keeps a comment being written, unsendable, when its target leaves the board', async () => {
    const queryClient = await showBoard();
    const user = userEvent.setup();
    const remove = (labels: string[]) => {
      const left = board(BOARD_ID, 'Flow', labels);
      mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: left }]);
      deliverBoardChanged(queryClient, PATH, mockBoardRevision(left));
    };
    click(flowNode(node('End')));
    await user.click(screen.getByRole('button', { name: 'Threads' }));
    await user.type(commentInput(), 'Is this the end?');

    remove(['Start', 'Middle']);
    await waitFor(() => expect(screen.queryByText('End')).not.toBeInTheDocument());
    expect(target()).toHaveTextContent('End');
    expect(within(drawer()).getByTestId('board-comment-gone')).toHaveTextContent(
      'This node is no longer on the board, so the comment cannot be sent.',
    );
    expect(commentInput()).toHaveValue('Is this the end?');
    expect(within(drawer()).queryByRole('button', { name: /^Post/ })).not.toBeInTheDocument();
    await user.click(commentInput());
    await user.keyboard('{Control>}{Enter}{/Control}');
    await settle();
    expect(threadRequests).toEqual([]);

    // A click on empty space closes it, as it does any drawer.
    click(emptySpace());
    await waitFor(() =>
      expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument(),
    );

    // A drawer with nothing typed closes with its target.
    await user.click(nodeBadge('Middle') as HTMLElement);
    await waitFor(() => expect(target()).toHaveTextContent('Middle'));
    remove(['Start']);
    await waitFor(() =>
      expect(screen.queryByTestId('board-comment-drawer')).not.toBeInTheDocument(),
    );
  });

  it('marks a thread read when it is opened', async () => {
    await showBoard();
    const user = userEvent.setup();

    await user.click(nodeBadge('Start') as HTMLElement);

    await within(drawer()).findByText('It is the entry point.');
    expect(shownComments()).toEqual(['person: Why start here?', 'agent: It is the entry point.']);
    await waitFor(() =>
      expect(threadRequests).toEqual([{ method: 'POST', route: 'threads/t-start/read', body: null }]),
    );
    await waitFor(() => expect(nodeBadge('Start')).toHaveAttribute('data-state', 'read'));
    // A thread already read is not marked again.
    await user.click(nodeBadge('Middle') as HTMLElement);
    await within(drawer()).findByText('Done.');
    await settle();
    expect(threadRequests).toHaveLength(1);
  });

  it('keeps Ctrl+Z and Delete typed in the drawer from the board', async () => {
    await showBoard();
    const user = userEvent.setup();
    // An edit there would be to undo.
    doubleClick(flowNode(node('End')));
    await screen.findByTestId('board-label-input');
    await user.keyboard('{Control>}a{/Control}Finish{Enter}');
    await waitFor(() => expect(posted).toHaveLength(1));
    await screen.findByText('Finish');

    // Opened by its badge, the drawer has the node selected, for Delete to act on
    // were it to reach the board.
    await user.click(nodeBadge('Middle') as HTMLElement);
    expect(commentInput()).toHaveFocus();
    await user.keyboard('ab{Control>}z{/Control}{Delete}{Backspace}');
    await settle();

    expect(posted).toHaveLength(1);
    expect(node('Finish')).toBeInTheDocument();
    expect(node('Middle')).toHaveAttribute('data-selected', 'true');
    expect(drawer()).toBeInTheDocument();
  });

  it('keeps Ctrl+Z pressed on a button of the drawer from undoing the board', async () => {
    await showBoard();
    const user = userEvent.setup();
    doubleClick(flowNode(node('End')));
    await screen.findByTestId('board-label-input');
    await user.keyboard('{Control>}a{/Control}Finish{Enter}');
    await waitFor(() => expect(posted).toHaveLength(1));
    await screen.findByText('Finish');

    click(flowNode(node('Middle')));
    await user.click(await screen.findByRole('button', { name: 'Threads' }));
    const close = within(drawer()).getByRole('button', { name: 'Close comments' });
    close.focus();
    expect(close).toHaveFocus();
    await user.keyboard('{Control>}z{/Control}');
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await settle();

    expect(posted).toHaveLength(1);
    expect(node('Finish')).toBeInTheDocument();
    expect(drawer()).toBeInTheDocument();

    // The same key on the drawing still undoes the edit.
    click(flowNode(node('Middle')));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toEqual([{ op: 'set-node', id: 'n2', label: 'End' }]);
    expect(await screen.findByText('End')).toBeInTheDocument();
  });

  it('brings in a new agent comment on board_comments_changed, without a reload', async () => {
    const queryClient = await showBoard();
    const user = userEvent.setup();
    await user.click(edgeBadge('e1') as HTMLElement);
    await within(drawer()).findByText('Is this arrow right?');

    const next = threads();
    next[2].comments.push({ author: 'agent', written_at: AT, body: 'Yes, it is.' });
    next[0].comments.push({ author: 'agent', written_at: AT, body: 'And it stays so.' });
    mockApi.setBoardComments(BOARD_ID, next);
    act(() => {
      applySessionEvent(
        {
          kind: 'board_comments_changed',
          session_id: SESSION_ID,
          path: PATH,
          thread_id: 't-arrow',
        },
        queryClient,
        null,
        SESSION_ID,
      );
    });

    await waitFor(() =>
      expect(shownComments()).toEqual(['person: Is this arrow right?', 'agent: Yes, it is.']),
    );
    await waitFor(() =>
      expect(nodeBadge('Start')).toHaveAccessibleName(
        '3 comments, with an unread reply from the agent',
      ),
    );
    expect(nodeBadge('Start')).toHaveAttribute('data-state', 'unread');
    // The open thread's new reply is read where it is shown.
    await waitFor(() =>
      expect(threadRequests).toContainEqual({
        method: 'POST',
        route: 'threads/t-arrow/read',
        body: null,
      }),
    );
  });
});
