/**
 * How the pane brings an arriving tail card (question, permission) into view:
 * not while the user has text selected in the transcript, and with the
 * arriving card's top visible when the cards are taller than the pane.
 *
 * Shared fixtures live in TranscriptPane.testkit.tsx.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { MAIN_THREAD_ID, SESSION_ID } from '@delta/api-mocks';
import { useLiveStore } from '../../store/liveStore';
import {
  bodyEl,
  installControllableResizeObserver,
  lookupObserver,
  renderPane,
  resetTranscriptPaneState,
  restoreResizeObserver,
  server,
} from './TranscriptPane.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** The user turn the mock main thread opens with: an older message. */
const USER_TEXT = 'What is a delta?';

const SCROLL_HEIGHT = 1000;
const CLIENT_HEIGHT = 400;
/** The `scrollTop` with the tail in view. */
const AT_BOTTOM = SCROLL_HEIGHT - CLIENT_HEIGHT;

const permissionNotice = (requestId: number) => ({
  kind: 'permission' as const,
  requestId,
  toolName: 'Bash',
  toolInput: '{"command":"ls"}',
  dismissed: false,
  queued: [],
  pendingCount: 1,
});

const questionNotice = (requestId: number) => ({
  kind: 'question' as const,
  requestId,
  threadId: MAIN_THREAD_ID,
  toolInput: JSON.stringify({
    questions: [
      {
        question: 'Which framework should we use?',
        header: 'Framework',
        options: [{ label: 'React' }, { label: 'Svelte' }],
        multiSelect: false,
      },
    ],
  }),
  dismissed: false,
});

/**
 * Give the body a scroll geometry (jsdom lays nothing out), with `scrollTop`
 * kept within its range as a browser keeps it.
 */
function scrollableBody(): HTMLElement {
  const body = bodyEl();
  let scrollTop = 0;
  Object.defineProperty(body, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Math.min(Math.max(value, 0), AT_BOTTOM);
    },
  });
  Object.defineProperty(body, 'scrollHeight', {
    configurable: true,
    get: () => SCROLL_HEIGHT,
  });
  Object.defineProperty(body, 'clientHeight', {
    configurable: true,
    get: () => CLIENT_HEIGHT,
  });
  body.getBoundingClientRect = () =>
    ({ top: 0, bottom: CLIENT_HEIGHT, height: CLIENT_HEIGHT }) as DOMRect;
  return body;
}

/** The user scrolls the body to `top`. */
function scrollTo(body: HTMLElement, top: number): void {
  body.scrollTop = top;
  fireEvent.scroll(body);
}

/** Report the tail block's layout, as its ResizeObserver would. */
function fireTailBlock(card: HTMLElement): void {
  const fire = lookupObserver(card.parentElement);
  expect(fire).not.toBeNull();
  act(() => fire!([], fire as unknown as ResizeObserver));
}

function showNotices(
  notices: (
    | ReturnType<typeof permissionNotice>
    | ReturnType<typeof questionNotice>
  )[],
): void {
  act(() => useLiveStore.setState({ notices: { [SESSION_ID]: notices } }));
}

function selectTextOf(element: Element): void {
  act(() => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
}

function clearSelection(): void {
  act(() => {
    window.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
  });
}

describe('TranscriptPane tail card reveal', () => {
  beforeEach(() => {
    resetTranscriptPaneState();
    installControllableResizeObserver();
  });
  afterEach(() => {
    restoreResizeObserver();
    window.getSelection()?.removeAllRanges();
  });

  describe('while text in the transcript is selected', () => {
    async function arriveDuringSelection(): Promise<HTMLElement> {
      renderPane();
      const message = await screen.findByText(USER_TEXT);
      const body = scrollableBody();
      scrollTo(body, 100);
      selectTextOf(message);

      showNotices([questionNotice(3)]);
      const card = await screen.findByTestId('question-card');
      fireTailBlock(card);
      return body;
    }

    it('leaves the transcript where it is when a question card arrives, and reveals the tail once the selection is cleared', async () => {
      const body = await arriveDuringSelection();
      expect(body.scrollTop).toBe(100);
      expect(window.getSelection()!.toString()).toBe(USER_TEXT);

      clearSelection();

      expect(body.scrollTop).toBe(AT_BOTTOM);
    });

    it('keeps holding the reveal while a press starts the next selection, and reveals on a release that leaves none', async () => {
      const body = await arriveDuringSelection();
      const message = screen.getByText(USER_TEXT);

      // Pressing the mouse collapses the selection before the drag selects
      // again: no reveal yet.
      fireEvent.pointerDown(message);
      clearSelection();
      expect(body.scrollTop).toBe(100);

      // The drag selects again and the button is released: still held back.
      selectTextOf(message);
      fireEvent.pointerUp(message);
      expect(body.scrollTop).toBe(100);

      // A plain click: the selection goes on the press and the release finds
      // none, so the tail is revealed.
      fireEvent.pointerDown(message);
      clearSelection();
      expect(body.scrollTop).toBe(100);
      fireEvent.pointerUp(message);
      expect(body.scrollTop).toBe(AT_BOTTOM);
    });

    it('reveals the tail once the user scrolls down', async () => {
      const body = await arriveDuringSelection();

      scrollTo(body, 150);

      expect(body.scrollTop).toBe(AT_BOTTOM);
    });

    it('does not reveal on a scroll up', async () => {
      const body = await arriveDuringSelection();

      scrollTo(body, 50);

      expect(body.scrollTop).toBe(50);
    });

    it('does not follow the held card as it grows, even with stick armed', async () => {
      renderPane();
      const message = await screen.findByText(USER_TEXT);
      const body = scrollableBody();
      // The selected message is in view at the tail, so stick is armed.
      scrollTo(body, AT_BOTTOM);
      selectTextOf(message);
      let scrollHeight = SCROLL_HEIGHT;
      let scrollTop = AT_BOTTOM;
      Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        get: () => scrollHeight,
      });
      Object.defineProperty(body, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.min(
            Math.max(value, 0),
            scrollHeight - CLIENT_HEIGHT,
          );
        },
      });

      showNotices([questionNotice(3)]);
      const card = await screen.findByTestId('question-card');
      scrollHeight = SCROLL_HEIGHT + 300;
      fireTailBlock(card);
      expect(body.scrollTop).toBe(AT_BOTTOM);

      // The card grows (an inline error): still held back.
      scrollHeight = SCROLL_HEIGHT + 400;
      fireTailBlock(card);
      expect(body.scrollTop).toBe(AT_BOTTOM);

      clearSelection();

      expect(body.scrollTop).toBe(SCROLL_HEIGHT + 400 - CLIENT_HEIGHT);
    });

    it('reveals nothing once the card went before the selection was cleared', async () => {
      const body = await arriveDuringSelection();
      showNotices([]);

      clearSelection();

      expect(body.scrollTop).toBe(100);
    });
  });

  it('brings the arriving card into view when the cards are taller than the pane', async () => {
    showNotices([permissionNotice(7)]);
    renderPane();
    const permission = await screen.findByTestId('permission-notice');
    const body = scrollableBody();
    fireTailBlock(permission);

    // The user scrolls up to read; a question then arrives above the
    // permission card, and the two together are taller than the pane: the
    // question's top lies 300px above the bottom-aligned view.
    scrollTo(body, 100);
    showNotices([questionNotice(3), permissionNotice(7)]);
    const question = await screen.findByTestId('question-card');
    const QUESTION_OFFSET = AT_BOTTOM - 300;
    question.getBoundingClientRect = () =>
      ({
        top: QUESTION_OFFSET - body.scrollTop,
        height: 350,
      }) as DOMRect;
    permission.getBoundingClientRect = () =>
      ({
        top: QUESTION_OFFSET + 358 - body.scrollTop,
        height: 300,
      }) as DOMRect;

    fireTailBlock(question);

    // Aligning the bottom alone would leave the question's top 300px above
    // the view; its top now sits at the visible top, below the top region's
    // reserve (the body's top padding).
    const visibleTop = parseFloat(getComputedStyle(body).paddingTop) || 0;
    expect(question.getBoundingClientRect().top).toBe(visibleTop);
    expect(body.scrollTop).toBeLessThan(AT_BOTTOM);
  });

  it('aligns the bottom when the arriving card fits', async () => {
    renderPane();
    await screen.findByTestId('bottom-overlay');
    const body = scrollableBody();
    scrollTo(body, 100);

    showNotices([permissionNotice(7)]);
    const permission = await screen.findByTestId('permission-notice');
    permission.getBoundingClientRect = () =>
      ({ top: SCROLL_HEIGHT - 200 - body.scrollTop, height: 150 }) as DOMRect;
    fireTailBlock(permission);

    expect(body.scrollTop).toBe(AT_BOTTOM);
  });
});
