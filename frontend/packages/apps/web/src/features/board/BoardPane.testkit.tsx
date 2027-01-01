import { expect, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SetupServer } from 'msw/node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SESSION_ID, type MockApi } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { Board, BoardChangeAuthor, BoardOp, BoardOpsRequest } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { applySessionEvent } from '../../data/applySessionEvent';
import { useNavStore } from '../../store/navStore';
import { BoardPane } from './BoardPane';
import { forgetKeptViews } from './keptViews';
import { useCommentsRequestStore } from './openBoardComments';
import { LAYOUT_TIMEOUT_MS, layout } from './layout';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * What the board pane's tests share: a board to show, the browser APIs jsdom
 * lacks, rendering the pane against the mock backend, and delivering the
 * `board_changed` event `/ws` would.
 */

// A click opens the comment drawer a moment later, and its heading repeats the name
// of what was clicked: queries by text leave it out, to find the drawing's.
configure({ defaultIgnore: 'script, style, [data-testid="board-comment-target"]' });

// A board is drawn only once its layout is done, which on a machine busy with
// other suites can take longer than the testing library's default second.
// Waiting as long as the layout itself is allowed keeps the board's tests from
// failing on load alone; it changes no assertion.
configure({ asyncUtilTimeout: LAYOUT_TIMEOUT_MS });

/**
 * A board of one node per label (`n0`, `n1`, …), the first with a note, and
 * an edge between each two in turn (`e0`, `e1`, …), the first labelled.
 */
export function board(id: string, title: string, labels: string[]): Board {
  return {
    id,
    title,
    groups: [],
    lanes: [],
    nodes: labels.map((label, index) => ({
      id: `n${index}`,
      label,
      note: index === 0 ? `about ${label}` : null,
      lane: null,
      group: null,
    })),
    edges: labels.slice(1).map((_, index) => ({
      id: `e${index}`,
      from: `n${index}`,
      to: `n${index + 1}`,
      label: index === 0 ? 'leads to' : null,
    })),
  };
}

/**
 * Give jsdom what the pane needs and it lacks: a `matchMedia` that prefers
 * no reduced motion, and a 2D canvas measuring text in a fixed-advance font.
 * Call in `beforeAll`.
 */
export function stubBoardBrowser(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        font: '',
        measureText: (text: string) => ({ width: text.length * 7 }),
      }) as unknown as CanvasRenderingContext2D,
  );
}

/**
 * Load ELK and lay a small board out once, so that a test's wait for its
 * first board is not spent loading and compiling ELK (see `layout`), a cost
 * only the first layout in a module pays. Await in `beforeAll`.
 */
export async function warmUpLayout(): Promise<void> {
  const warm = board('warm-up', 'Warm-up', ['a', 'b']);
  await layout(
    warm,
    {
      nodes: new Map(warm.nodes.map((node) => [node.id, { width: 40, height: 20 }])),
      edgeLabels: new Map(),
      laneNames: new Map(),
      groupNames: new Map(),
    },
    null,
  );
}

/**
 * Draw a small board in the pane once, with the comment drawer open on a node,
 * then forget it, so that the first test in a module does not pay alone for
 * loading ELK (see {@link warmUpLayout}) and for the first render of the pane,
 * React Flow and the drawer, which take several times as long as any later
 * one: on a busy machine, enough to run that one test out of time. Await in
 * `beforeAll`, once the server listens and the browser is stubbed; it leaves
 * the mock's board files to the test that sets its own.
 */
export async function warmUpPane(mockApi: MockApi): Promise<void> {
  await warmUpLayout();
  const warm = board('warm-up', 'Warm-up', ['a', 'b']);
  const path = 'warm-up.board.json';
  mockApi.setBoardFiles(SESSION_ID, [{ path, board: warm }]);
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
  renderPane();
  await drawingReady();
  act(() =>
    useCommentsRequestStore.setState({
      request: { sessionId: SESSION_ID, path, item: { kind: 'node', id: 'n0' }, comment: null },
    }),
  );
  await screen.findByTestId('board-comment-input', undefined, LAYOUT_WAIT);
  cleanup();
  useCommentsRequestStore.setState({ request: null });
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetKeptViews();
}

/** Render the pane for the mock's first session; its query client is returned. */
export function renderPane(): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <BoardPane sessionId={SESSION_ID} />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

/**
 * Wait until the drawing is shown and React Flow has set it up (see
 * `BoardView`'s `aria-busy`): before that, its nodes can be drawn while its
 * edge labels are not and its handles start no connection.
 */
export async function drawingReady(): Promise<void> {
  await waitFor(
    () => expect(screen.getByTestId('board-view')).toHaveAttribute('aria-busy', 'false'),
    LAYOUT_WAIT,
  );
}

/**
 * How long to wait for a layout: as long as the layout is given before it is
 * stopped, since on a machine busy with other suites it can take longer than
 * `waitFor`'s default second.
 */
export const LAYOUT_WAIT = { timeout: LAYOUT_TIMEOUT_MS };

/**
 * The time to give a pane test that waits for `drawings` boards to be laid out
 * and drawn, in place of vitest's default 5 seconds. Each of those waits is
 * allowed as long as a layout is given before it is stopped (see
 * `asyncUtilTimeout` above), so a test that waits for several can take longer
 * than the default on a machine busy with other suites, though nothing is
 * wrong; past this, one of those waits would have failed on its own. (Only a
 * layout after the first is stopped at that limit: `useBoardLayout` gives the
 * first no limit.)
 */
export function drawingsTimeout(drawings: number): { timeout: number } {
  return { timeout: drawings * LAYOUT_TIMEOUT_MS };
}

/**
 * Deliver a `board_changed` for the focused session, as `/ws` would: by
 * default the agent's change.
 */
export function deliverBoardChanged(
  queryClient: QueryClient,
  path: string,
  revision: string,
  author: BoardChangeAuthor = 'agent',
): void {
  act(() => {
    applySessionEvent(
      { kind: 'board_changed', session_id: SESSION_ID, path, revision, author },
      queryClient,
      null,
      SESSION_ID,
    );
  });
}

/**
 * The batches the pane posts through `server`, in order, as they are posted.
 * Call once, before the server listens; empty the array between tests.
 */
export function recordBoardOps(server: SetupServer): BoardOp[][] {
  const posted: BoardOp[][] = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/board/ops')) {
      void request
        .clone()
        .json()
        .then((body) => posted.push((body as BoardOpsRequest).ops));
    }
  });
  return posted;
}

/** A discussion request the pane made: its method, the route's tail, its body. */
export interface DiscussionRequest {
  method: string;
  route: string;
  body: unknown;
}

/**
 * The posts the pane makes to the board's discussions through `server` (a
 * start, a reply, a read), in order, as they are made. Call once, before the
 * server listens; empty the array between tests.
 */
export function recordDiscussionRequests(server: SetupServer): DiscussionRequest[] {
  const requests: DiscussionRequest[] = [];
  server.events.on('request:start', ({ request }) => {
    const { pathname } = new URL(request.url);
    const at = pathname.indexOf('/board/discussions');
    if (at === -1 || request.method !== 'POST') {
      return;
    }
    const route = pathname.slice(at + '/board/'.length);
    void request
      .clone()
      .text()
      .then((text) =>
        requests.push({
          method: request.method,
          route,
          body: text === '' ? null : JSON.parse(text),
        }),
      );
  });
  return requests;
}

/** The drawn node whose label is `label`. */
export function node(label: string): HTMLElement {
  const found = screen
    .getAllByTestId('board-node')
    .find((element) => element.textContent?.startsWith(label));
  expect(found, label).toBeDefined();
  return found as HTMLElement;
}

/** React Flow's wrapper of a drawn node: what takes its clicks. */
export function flowNode(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>('.react-flow__node') as HTMLElement;
}

/** The drawing's empty space. */
export function emptySpace(): HTMLElement {
  return document.querySelector<HTMLElement>('.react-flow__pane') as HTMLElement;
}

/**
 * The accessible names of a toolbar's buttons, in order: an icon button's
 * `aria-label`, or the text of one that shows a word.
 */
export function toolbarButtonNames(toolbar: HTMLElement): (string | null)[] {
  return Array.from(toolbar.querySelectorAll('button')).map(
    (button) => button.getAttribute('aria-label') ?? button.textContent,
  );
}

/*
 * Clicks on the drawing are fired rather than typed through `userEvent`: its
 * `mousedown` reaches d3-zoom, which cannot handle the event jsdom builds
 * (no `view`). A pointer press comes first, as in a browser, so the drawing
 * takes the focus.
 */

/** Click `element` in the drawing. */
export function click(element: Element) {
  fireEvent.pointerDown(element);
  fireEvent.click(element);
}

/** Double-click `element` in the drawing, once a click has selected it. */
export function doubleClick(element: Element) {
  click(element);
  quickDoubleClick(element);
}

/** Double-click `element` in the drawing as it is, its clicks counted as a browser does. */
export function quickDoubleClick(element: Element) {
  fireEvent.pointerDown(element);
  fireEvent.click(element, { detail: 1 });
  fireEvent.click(element, { detail: 2 });
  fireEvent.doubleClick(element, { detail: 2 });
}

/** Double-click the drawing's empty space at a point of the drawing. */
export function doubleClickAt(clientX: number, clientY: number) {
  click(emptySpace());
  fireEvent.doubleClick(emptySpace(), { clientX, clientY });
}

/** Where `element` is placed on the drawing: its own style says, as jsdom lays nothing out. */
export function placeOf(element: HTMLElement) {
  const { transform, width, height } = element.style;
  const [x, y] = (transform.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
  return { x, y, width: parseFloat(width), height: parseFloat(height) };
}

/** Let the pane settle, so that a post it would make has been made. */
export async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
}
