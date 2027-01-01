/**
 * The quote a thread was branched from, shown above its first message: when
 * it shows, how a long one folds, and the jump back to the message it was
 * taken from.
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
  vi,
} from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BRANCH_THREAD_ID,
  MAIN_THREAD_ID,
  mockThreads,
} from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { Thread } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useNavStore } from '../../store/navStore';
import { installQuoteLayout } from './FoldableQuote.testkit';
import { TranscriptPane } from './TranscriptPane';
import {
  bodyEl,
  renderPane,
  resetTranscriptPaneState,
  server,
} from './TranscriptPane.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const LONG_QUOTE = ['one', 'two', 'three', 'four', 'five', 'six'].join('\n');
const LONG_SINGLE_LINE_QUOTE = 'a passage that runs on without a break '.repeat(6).trim();

/** The mock threads, the branch carrying `quote`. */
function threadsWithQuote(quote: string | null): Thread[] {
  return mockThreads.map((thread) =>
    thread.id === BRANCH_THREAD_ID ? { ...thread, locator_quote: quote } : thread,
  );
}

/**
 * The pane over `threads`, showing whichever thread the nav store makes
 * active, as the workspace does: a jump that switches the active thread
 * re-renders the pane on the thread it switched to.
 */
function renderFollowingNav(threads: Thread[]) {
  function Connected() {
    const activeThreadId = useNavStore((state) => state.activeThreadId);
    const active = threads.find((t) => t.id === activeThreadId) ?? null;
    return <TranscriptPane threads={threads} activeThread={active} readOnly={false} />;
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <Connected />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('TranscriptPane thread quote', () => {
  beforeEach(resetTranscriptPaneState);

  it('shows the quote above the first message of a branched thread, in the scrolling body', async () => {
    renderPane(threadsWithQuote('the selected passage'), BRANCH_THREAD_ID);
    const firstMessage = await screen.findByText(
      'Where does the word delta come from?',
    );

    const quote = screen.getByTestId('thread-quote');
    expect(within(quote).getByTestId('thread-quote-text')).toHaveTextContent(
      '“the selected passage”',
    );
    // Above the first message, in document order.
    expect(
      quote.compareDocumentPosition(firstMessage) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // In the same scroll container as the messages, so it scrolls away with
    // them, and not in the top region pinned over them.
    const body = bodyEl();
    expect(body).toContainElement(quote);
    expect(body).toContainElement(firstMessage);
    expect(quote.closest('.absolute')).toBeNull();
  });

  it('shows nothing for a thread without a quote', async () => {
    renderPane(threadsWithQuote(null), BRANCH_THREAD_ID);
    await screen.findByText('Where does the word delta come from?');
    expect(screen.queryByTestId('thread-quote')).toBeNull();
  });

  it('shows nothing on the main thread', async () => {
    renderPane(threadsWithQuote('the selected passage'), MAIN_THREAD_ID);
    await screen.findByText('What is a delta?');
    expect(screen.queryByTestId('thread-quote')).toBeNull();
  });

  it('folds a long quote and unfolds it, without naming a line count', async () => {
    const layout = installQuoteLayout(['thread-quote-text']);
    try {
      renderPane(threadsWithQuote(LONG_QUOTE), BRANCH_THREAD_ID);
      await screen.findByText('Where does the word delta come from?');
      const text = screen.getByTestId('thread-quote-text');
      expect(text).toHaveAttribute('data-folded', 'true');
      expect(text.textContent).toBe(`“${LONG_QUOTE}”`);

      const toggle = screen.getByRole('button', { name: 'Show all' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);

      expect(text).not.toHaveAttribute('data-folded');
      const fold = screen.getByRole('button', { name: 'Show less' });
      expect(fold).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(fold);
      expect(text).toHaveAttribute('data-folded', 'true');
    } finally {
      layout.restore();
    }
  });

  it('folds a long quote with no line break once it wraps past three lines', async () => {
    const layout = installQuoteLayout(['thread-quote-text']);
    try {
      renderPane(threadsWithQuote(LONG_SINGLE_LINE_QUOTE), BRANCH_THREAD_ID);
      await screen.findByText('Where does the word delta come from?');
      const text = screen.getByTestId('thread-quote-text');
      expect(text).toHaveAttribute('data-folded', 'true');
      expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();

      // Wide enough for the whole line to fit in three lines.
      layout.setWidth(2000);
      expect(text).not.toHaveAttribute('data-folded');
      expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
    } finally {
      layout.restore();
    }
  });

  it('moves to the thread’s root message in the parent thread from the quote', async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      useNavStore.setState({ activeThreadId: BRANCH_THREAD_ID });
      renderFollowingNav(threadsWithQuote('the selected passage'));
      await screen.findByText('Where does the word delta come from?');

      fireEvent.click(screen.getByRole('button', { name: 'Go to the message' }));

      // The parent thread becomes active with the root message as the jump's
      // target, so the pane lands on it rather than on the thread's tail.
      expect(useNavStore.getState().activeThreadId).toBe(MAIN_THREAD_ID);
      expect(useNavStore.getState().activeThreadJumpTarget).toEqual({
        threadId: MAIN_THREAD_ID,
        targetUuid: 'uuid-a1',
      });
      // Once the parent's messages render, the root message is scrolled to.
      await waitFor(() =>
        expect(
          scrollIntoView.mock.contexts.some(
            (el) =>
              el instanceof HTMLElement &&
              el.matches('article[data-message-uuid="uuid-a1"]'),
          ),
        ).toBe(true),
      );
      // The jump's intent is cleared once it has landed.
      await waitFor(() =>
        expect(useNavStore.getState().activeThreadJumpTarget).toBeNull(),
      );
      expect(screen.queryByTestId('thread-quote')).toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
