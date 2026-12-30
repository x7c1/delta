import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
import { consoleSink } from '../../reporting/consoleSink';
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  deliverBoardChanged,
  drawingReady,
  flowNode,
  node,
  renderPane,
  stubBoardBrowser,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetKeptViews, keepView } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { chooseBoard, forgetBoardChoices } from './useSessionBoard';

/**
 * A chosen board that cannot be drawn: the choice is remembered, so its crash
 * must leave the tabs to choose another from.
 */

vi.mock('../../reporting/consoleSink', () => ({ consoleSink: vi.fn() }));

/** Whether the comment drawer throws. */
const drawer = vi.hoisted(() => ({ broken: false }));
vi.mock('./BoardCommentDrawer', async (importActual) => {
  const actual = await importActual<typeof import('./BoardCommentDrawer')>();
  return {
    ...actual,
    BoardCommentDrawer: (props: Parameters<typeof actual.BoardCommentDrawer>[0]) => {
      if (drawer.broken) {
        throw new Error('the drawer crashed');
      }
      return <actual.BoardCommentDrawer {...props} />;
    },
  };
});

const mockApi = createMockApi();
const server = setupServer(...mockApi.handlers);

beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  stubBoardBrowser();
  await warmUpLayout();
});
beforeEach(() => {
  drawer.broken = false;
  forgetBoardChoices();
  forgetBoardLayouts();
  forgetKeptViews();
  vi.mocked(consoleSink).mockClear();
  // React writes a caught crash to the console.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
  mockApi.setBoardFiles(SESSION_ID, [
    { path: 'broken.board.json', board: board('b-1', 'Broken', ['Lost']) },
    { path: 'sound.board.json', board: board('b-2', 'Sound', ['Start', 'End']) },
  ]);
  // The server answers one board in a shape the page was not built for.
  server.use(
    http.get('*/api/sessions/:id/board', ({ request }) =>
      new URL(request.url).searchParams.get('path') === 'broken.board.json'
        ? HttpResponse.json({
            board: { id: 'b-1', title: 'Broken', lanes: null, nodes: null, edges: null },
            revision: 'r1',
          })
        : undefined,
    ),
  );
  chooseBoard(SESSION_ID, 'broken.board.json');
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const reported = () =>
  vi.mocked(consoleSink).mock.calls.map(([{ operation }]) => operation);

it('leaves the tabs, and draws another board chosen from them', async () => {
  renderPane();

  expect(await screen.findByText('This board could not be displayed.')).toBeInTheDocument();
  expect(reported()).toEqual(['region.board-drawing']);
  // The report says which board: nothing else in it does.
  expect(vi.mocked(consoleSink).mock.calls[0][0].details).toMatchObject({
    path: 'broken.board.json',
  });

  await userEvent.click(within(screen.getByRole('tablist')).getByText('Sound'));

  await drawingReady();
  expect(screen.getByText('Start')).toBeInTheDocument();
  expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
  expect(reported()).toEqual(['region.board-drawing']);
});

it('leaves the tabs when the comments were left open on it, too', async () => {
  keepView(SESSION_ID, 'broken.board.json', { comments: { kind: 'node', id: 'n0' } });
  renderPane();

  expect(await screen.findByText('This board could not be displayed.')).toBeInTheDocument();
  expect(within(screen.getByRole('tablist')).getByText('Sound')).toBeInTheDocument();
  await waitFor(() => expect(reported()).toEqual(['region.board-drawing']));
});

it('draws the board again without the comments that crashed it', async () => {
  drawer.broken = true;
  chooseBoard(SESSION_ID, 'sound.board.json');
  keepView(SESSION_ID, 'sound.board.json', { comments: { kind: 'node', id: 'n0' } });
  renderPane();
  await screen.findByText('This board could not be displayed.');

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

  await drawingReady();
  expect(screen.getByText('Start')).toBeInTheDocument();
  expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
});

it('leaves the tabs when a board turns into one it cannot draw while something is selected', async () => {
  mockApi.setBoardFiles(SESSION_ID, [
    { path: 'sound.board.json', board: board('b-2', 'Sound', ['Start', 'End']) },
    { path: 'other.board.json', board: board('b-3', 'Other', ['Elsewhere']) },
  ]);
  chooseBoard(SESSION_ID, 'sound.board.json');
  const queryClient = renderPane();
  await drawingReady();
  click(flowNode(node('Start')));
  await waitFor(() => expect(node('Start')).toHaveAttribute('data-selected', 'true'));

  // Its next answer is in a shape the page was not built for.
  server.use(
    http.get('*/api/sessions/:id/board', ({ request }) =>
      new URL(request.url).searchParams.get('path') === 'sound.board.json'
        ? HttpResponse.json({
            board: { id: 'b-2', title: 'Sound', lanes: null, nodes: null, edges: null },
            revision: 'r2',
          })
        : undefined,
    ),
  );
  deliverBoardChanged(queryClient, 'sound.board.json', 'r2');

  // The drawing's own notice, not the whole region's.
  expect(await screen.findByText('This board could not be displayed.')).toBeInTheDocument();
  expect(screen.queryByText('The board could not be displayed.')).not.toBeInTheDocument();
  expect(reported()).toEqual(['region.board-drawing']);

  await userEvent.click(within(screen.getByRole('tablist')).getByText('Other'));
  await drawingReady();
  expect(screen.getByText('Elsewhere')).toBeInTheDocument();
  expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
});
