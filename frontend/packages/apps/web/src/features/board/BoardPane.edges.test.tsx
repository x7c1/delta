import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { SESSION_ID, createMockApi } from '@delta/api-mocks';
import { useNavStore } from '../../store/navStore';
import {
  board,
  click,
  doubleClick,
  drawingReady,
  emptySpace,
  flowNode,
  node,
  recordBoardOps,
  renderPane,
  settle,
  stubBoardBrowser,
  toolbarButtonNames,
  warmUpLayout,
} from './BoardPane.testkit';
import { forgetPersonRevisions } from './personRevisions';
import { forgetKeptViews } from './keptViews';
import { forgetBoardLayouts } from './useBoardLayout';
import { forgetBoardChoices } from './useSessionBoard';

/**
 * Editing a board's edges in the pane, against the mock backend: connecting
 * two nodes by dragging a handle, selecting, labelling and removing edges,
 * the batch each confirmed edit posts, and the keys and where they act.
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
  // jsdom has no layout to hit-test; React Flow asks while connecting.
  if (typeof document.elementFromPoint !== 'function') {
    document.elementFromPoint = () => null;
  }
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  forgetBoardLayouts();
  forgetKeptViews();
});
afterAll(() => server.close());

beforeEach(() => {
  posted.length = 0;
  forgetBoardLayouts();
  forgetBoardChoices();
  forgetPersonRevisions();
  useNavStore.setState({
    focusedSessionId: SESSION_ID,
    boardOpenBySession: { [SESSION_ID]: true },
  });
});

/**
 * Show a board of `labels` (see `board`: `e0` from the first node to the
 * second, labelled "leads to", then `e1`, … unlabelled) and wait for it.
 */
async function showBoard(labels: string[]) {
  mockApi.setBoardFiles(SESSION_ID, [{ path: PATH, board: board('b-1', 'Flow', labels) }]);
  renderPane();
  await screen.findByText(labels[0]);
  await drawingReady();
}

/** The arrowhead of the edge `id`: a click on it is a click on the edge. */
function arrow(id: string): Element {
  const found = screen
    .getAllByTestId('board-edge-arrow')
    .find((element) => element.getAttribute('data-edge') === id);
  expect(found, id).toBeDefined();
  return found as Element;
}

/** The label box of the edge labelled `text`. */
function edgeLabel(text: string): HTMLElement {
  return screen.getByText(text).closest<HTMLElement>('.delta-board-edge-label') as HTMLElement;
}

/**
 * Where React Flow takes the drawing to be on the screen while connecting.
 * jsdom lays nothing out, so the drawing has no size, and React Flow would
 * pan it on its own (as it does when a connection is dragged near the edge);
 * a drawing far larger than the board, whose origin is the screen's, keeps
 * the view still.
 */
const DRAWING_ORIGIN = -500;

/**
 * The centre of the node labelled `label` on the screen, as React Flow takes
 * it while connecting (see {@link DRAWING_ORIGIN}). The view in jsdom is not
 * panned or zoomed (the pane has no size to fit), so a node's place on the
 * drawing is its place there.
 */
function centreOf(label: string): { clientX: number; clientY: number } {
  const wrapper = flowNode(node(label));
  expect(document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform).toBe(
    'translate(0px) scale(1)',
  );
  const [x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/
    .exec(wrapper.style.transform)
    ?.slice(1)
    .map(Number) ?? [NaN, NaN];
  return {
    clientX: x + parseFloat(wrapper.style.width) / 2 + DRAWING_ORIGIN,
    clientY: y + parseFloat(wrapper.style.height) / 2 + DRAWING_ORIGIN,
  };
}

/** Start dragging from the handle of the node `id` and move over `to`. */
function dragFromHandle(id: string, to: { clientX: number; clientY: number }) {
  const flow = document.querySelector('.react-flow') as HTMLElement;
  vi.spyOn(flow, 'getBoundingClientRect').mockReturnValue({
    x: DRAWING_ORIGIN,
    y: DRAWING_ORIGIN,
    left: DRAWING_ORIGIN,
    top: DRAWING_ORIGIN,
    width: 2000,
    height: 2000,
    right: DRAWING_ORIGIN + 2000,
    bottom: DRAWING_ORIGIN + 2000,
    toJSON: () => ({}),
  });
  const handle = screen.getByTestId(`board-handle-${id}`);
  fireEvent.mouseDown(handle, { button: 0, clientX: 0, clientY: 0 });
  fireEvent.mouseMove(document, to);
}

/** Drop the connection being dragged at `at`. */
function drop(at: { clientX: number; clientY: number }) {
  fireEvent.mouseUp(document, at);
}

describe('BoardPane edge editing', () => {
  describe('connecting', () => {
    it('adds an edge when a handle is dragged to another node', async () => {
      await showBoard(['Start', 'Middle', 'End']);

      dragFromHandle('n0', centreOf('End'));
      expect(screen.getByTestId('board-connect-target')).toHaveAttribute('data-node', 'n2');
      drop(centreOf('End'));

      await waitFor(() => expect(posted).toEqual([[{ op: 'add-edge', from: 'n0', to: 'n2' }]]));
      expect(screen.queryByTestId('board-connect-target')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getAllByTestId('board-edge-arrow')).toHaveLength(3));
    });

    it('adds nothing on the node itself, a node joined from it already, or empty space', async () => {
      await showBoard(['Start', 'Middle', 'End']);

      dragFromHandle('n0', centreOf('Start'));
      expect(screen.queryByTestId('board-connect-target')).not.toBeInTheDocument();
      drop(centreOf('Start'));

      // n0 > n1 is there already (e0).
      dragFromHandle('n0', centreOf('Middle'));
      expect(screen.queryByTestId('board-connect-target')).not.toBeInTheDocument();
      drop(centreOf('Middle'));

      const nowhere = { clientX: 600, clientY: 600 };
      dragFromHandle('n0', nowhere);
      drop(nowhere);

      await settle();
      expect(posted).toEqual([]);
    });
  });

  describe('selecting', () => {
    it('selects an edge by its arrow, with a toolbar; a node, empty space, Escape clear it', async () => {
      await showBoard(['Start', 'Middle', 'End']);
      const user = userEvent.setup();

      click(arrow('e1'));

      expect(arrow('e1')).toHaveAttribute('data-selected', 'true');
      const toolbar = screen.getByTestId('board-edge-toolbar');
      expect(toolbarButtonNames(toolbar)).toEqual(['Discussions', 'Remove']);
      expect(within(toolbar).queryByRole('button', { name: 'Label' })).not.toBeInTheDocument();
      expect(within(toolbar).getByRole('button', { name: 'Discussions' })).toHaveAttribute(
        'title',
        'Discussions',
      );
      expect(within(toolbar).getByRole('button', { name: 'Remove' })).toHaveClass('text-danger');
      expect(screen.getByTestId('board-view')).toHaveFocus();

      click(flowNode(node('Start')));
      expect(arrow('e1')).not.toHaveAttribute('data-selected');
      expect(screen.queryByTestId('board-edge-toolbar')).not.toBeInTheDocument();
      expect(node('Start')).toHaveAttribute('data-selected', 'true');

      click(arrow('e1'));
      expect(node('Start')).not.toHaveAttribute('data-selected');
      expect(screen.queryByTestId('board-node-toolbar')).not.toBeInTheDocument();
      click(emptySpace());
      expect(arrow('e1')).not.toHaveAttribute('data-selected');
      expect(screen.queryByTestId('board-edge-toolbar')).not.toBeInTheDocument();

      click(arrow('e1'));
      await user.keyboard('{Escape}');
      expect(arrow('e1')).not.toHaveAttribute('data-selected');
    });

    it('selects an edge by its label', async () => {
      await showBoard(['Start', 'End']);

      click(edgeLabel('leads to'));

      expect(edgeLabel('leads to')).toHaveAttribute('data-selected', 'true');
      expect(arrow('e0')).toHaveAttribute('data-selected', 'true');
      expect(screen.getByTestId('board-edge-toolbar')).toBeInTheDocument();
    });
  });

  describe('a label beside its line', () => {
    const LABELS = ['goes straight on to it', 'turns off'];

    /**
     * Show a board whose edges `e0` and `e1` leave one node side by side, `e0`
     * straight down, with a label that has a place beside it only.
     */
    async function showBranch() {
      const shown = board('b-1', 'Flow', ['Start', 'Next', 'Aside']);
      mockApi.setBoardFiles(SESSION_ID, [
        {
          path: PATH,
          board: {
            ...shown,
            lanes: ['main', 'side'].map((id) => ({ id, label: id, group: null })),
            nodes: shown.nodes.map((each, index) => ({ ...each, lane: index < 2 ? 'main' : 'side' })),
            edges: LABELS.map((label, index) => ({
              id: `e${index}`,
              from: 'n0',
              to: `n${index + 1}`,
              label,
            })),
          },
        },
      ]);
      renderPane();
      await screen.findByText('Start');
      await drawingReady();
    }

    it('leaves the line drawn whole past it', async () => {
      await showBranch();

      // The line, straight down, and the boxes cut out of the drawing's lines.
      const line = document.querySelector('.react-flow__edge[data-id="e0"] .react-flow__edge-path');
      const [x, top, endX, bottom] = (line?.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
      expect(endX).toBe(x);
      const cut = screen.getByTestId('board-label-gaps').querySelector('path')?.getAttribute('d');
      const boxes = [...(cut ?? '').matchAll(/M(\S+) (\S+?)h(\S+?)v(\S+?)h/g)]
        .slice(1)
        .map((box) => box.slice(1).map(Number));
      expect(boxes).toHaveLength(LABELS.length);
      for (const [left, boxTop, width, height] of boxes) {
        const isCut = left < x && x < left + width && boxTop < bottom && top < boxTop + height;
        expect(isCut).toBe(false);
      }
    });

    it('selects its edge at a click and, at a double-click, opens in place, to grow away from the line', async () => {
      await showBranch();
      const label = edgeLabel(LABELS[0]);
      const middle = Number(/translate\(([-\d.]+)px/.exec(label.style.transform)?.[1]);

      click(label);

      expect(arrow('e0')).toHaveAttribute('data-selected', 'true');
      expect(arrow('e1')).not.toHaveAttribute('data-selected');

      doubleClick(label);
      const input = await screen.findByTestId('board-edge-label-input');
      // Its right end, by the line, is the label's, and stays there as it grows.
      const { transform } = screen.getByTestId('board-edge-label-editor').style;
      expect(transform).toMatch(/^translate\(-100%, -50%\)/);
      const right = Number(/translate\(([-\d.]+)px/.exec(transform)?.[1]);
      expect(right).toBeCloseTo(middle + parseFloat(input.style.minWidth) / 2);
    });

    it('has its comment badge at the top left, off the line at its right', async () => {
      mockApi.setBoardComments('b-1', [
        {
          id: 't-0',
          target: { kind: 'edge', id: 'e0' },
          started_at: '2026-12-20T02:00:00Z',
          comments: [{ author: 'person', written_at: '2026-12-20T02:00:00Z', body: 'Why?' }],
          personRead: 1,
        },
      ]);
      await showBranch();

      const badge = await screen.findByTestId('board-comment-badge');
      mockApi.setBoardComments('b-1', []);

      const centre = (element: HTMLElement) =>
        Number(/translate\(([-\d.]+)px/.exec(element.style.transform)?.[1]);
      // Its right end reaches a little over the label's left.
      expect(badge.style.transform).toMatch(/^translate\(-100%, -50%\)/);
      expect(centre(badge)).toBeLessThan(centre(edgeLabel(LABELS[0])));
    });
  });

  describe('labelling', () => {
    it('draws no edge under a label', async () => {
      await showBoard(['Start', 'End']);

      expect(arrow('e0').closest('[clip-path]')).toHaveAttribute(
        'clip-path',
        'url(#delta-board-label-gaps)',
      );
      const cut = screen.getByTestId('board-label-gaps').querySelector('path');
      // The drawing as a whole, and the label's box out of it.
      expect(cut?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
      expect(cut).toHaveAttribute('clip-rule', 'evenodd');
    });

    it('opens the input where the label is, at its size, and sets the new label', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      const label = edgeLabel('leads to');
      const { transform, fontSize, lineHeight } = label.style;

      doubleClick(label);

      const input = await screen.findByTestId('board-edge-label-input');
      expect(screen.getByTestId('board-edge-label-editor').style.transform).toBe(transform);
      expect(input.style.fontSize).toBe(fontSize);
      expect(input.style.lineHeight).toBe(lineHeight);
      // The label's box: 8 characters at 7px (see `stubBoardBrowser`) and 4px
      // of padding on each side.
      expect(input.style.minWidth).toBe('64px');
      expect(input).toHaveValue('leads to');
      expect(input).toHaveFocus();
      expect(screen.queryByText('leads to')).not.toBeInTheDocument();

      await user.clear(input);
      await user.keyboard('calls{Enter}');

      await waitFor(() =>
        expect(posted).toEqual([[{ op: 'set-edge', id: 'e0', label: 'calls' }]]),
      );
      expect(await screen.findByText('calls')).toBeInTheDocument();
    });

    it('labels an unlabelled edge by Enter, in an input at the middle of its route', async () => {
      await showBoard(['Start', 'Middle', 'End']);
      const user = userEvent.setup();
      click(arrow('e1'));

      await user.keyboard('{Enter}');
      const input = await screen.findByTestId('board-edge-label-input');
      expect(input).toHaveValue('');
      await user.keyboard('then{Enter}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-edge', id: 'e1', label: 'then' }]]));
    });

    it('labels an unlabelled edge by a double-click on its arrow', async () => {
      await showBoard(['Start', 'Middle', 'End']);
      const user = userEvent.setup();

      doubleClick(arrow('e1'));
      const input = await screen.findByTestId('board-edge-label-input');
      expect(input).toHaveValue('');
      expect(input).toHaveFocus();
      await user.keyboard('then{Enter}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-edge', id: 'e1', label: 'then' }]]));
    });

    it('clears the label when it is left empty', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      click(edgeLabel('leads to'));

      await user.keyboard('{Enter}');
      const input = await screen.findByTestId('board-edge-label-input');
      await user.clear(input);
      await user.keyboard('{Enter}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'set-edge', id: 'e0', label: null }]]));
      await waitFor(() => expect(screen.queryByText('leads to')).not.toBeInTheDocument());
    });

    it('posts nothing on Escape or an unchanged label', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();

      doubleClick(edgeLabel('leads to'));
      const input = await screen.findByTestId('board-edge-label-input');
      await user.clear(input);
      await user.keyboard('calls{Escape}');
      expect(screen.queryByTestId('board-edge-label-input')).not.toBeInTheDocument();
      expect(edgeLabel('leads to')).toBeInTheDocument();

      doubleClick(arrow('e0'));
      await screen.findByTestId('board-edge-label-input');
      await user.keyboard('{Enter}');

      await settle();
      expect(posted).toEqual([]);
    });

    it('leaves the label to an IME composition’s Enter', async () => {
      await showBoard(['Start', 'End']);
      doubleClick(edgeLabel('leads to'));
      const input = await screen.findByTestId('board-edge-label-input');

      fireEvent.change(input, { target: { value: '呼ぶ' } });
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      await settle();

      expect(posted).toEqual([]);
      expect(input).toBeInTheDocument();
    });
  });

  describe('removing', () => {
    it('removes the selected edge on Delete and shows the removal in place', async () => {
      await showBoard(['Start', 'End']);
      const user = userEvent.setup();
      click(arrow('e0'));

      await user.keyboard('{Delete}');

      await waitFor(() => expect(posted).toEqual([[{ op: 'remove-edge', id: 'e0' }]]));
      await waitFor(() =>
        expect(screen.getByTestId('rf__edge-e0')).toHaveClass('delta-board-removing'),
      );
      expect(screen.getByTestId('board-edge-label-removing')).toHaveTextContent('leads to');
      expect(screen.queryByTestId('board-edge-toolbar')).not.toBeInTheDocument();
    });

    it('removes the edge from the toolbar', async () => {
      await showBoard(['Start', 'Middle', 'End']);
      const user = userEvent.setup();
      click(arrow('e1'));

      await user.click(screen.getByRole('button', { name: 'Remove' }));

      await waitFor(() => expect(posted).toEqual([[{ op: 'remove-edge', id: 'e1' }]]));
    });

    it('acts on no key typed into an input outside the pane', async () => {
      await showBoard(['Start', 'End']);
      const outside = document.createElement('input');
      document.body.appendChild(outside);
      const user = userEvent.setup();
      try {
        click(arrow('e0'));

        await user.click(outside);
        await user.keyboard('ab{Backspace}{Delete}{Enter}');

        await settle();
        expect(posted).toEqual([]);
        expect(screen.queryByTestId('board-edge-label-input')).not.toBeInTheDocument();
      } finally {
        outside.remove();
      }
    });
  });
});
