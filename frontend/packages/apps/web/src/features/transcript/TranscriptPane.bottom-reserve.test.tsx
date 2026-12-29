/**
 * The dynamic bottom reserve: the body's bottom padding follows the measured
 * height of the composer overlay.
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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MAIN_THREAD_ID, SESSION_ID, mockThreads } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import { ApiProvider } from '../../data/apiContext';
import { useComposerStore } from '../../store/composerStore';
import { useLiveStore } from '../../store/liveStore';
import { TranscriptPane } from './TranscriptPane';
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

describe('TranscriptPane', () => {
  beforeEach(resetTranscriptPaneState);

  describe('dynamic bottom reserve (composer auto-grow follow)', () => {
    beforeEach(installControllableResizeObserver);
    afterEach(restoreResizeObserver);

    it('creates a ResizeObserver for the bottom overlay and drives padding-bottom from its measured height', async () => {
      renderPane();
      await waitFor(() =>
        expect(screen.getByTestId('bottom-overlay')).toBeInTheDocument(),
      );
      const overlay = screen.getByTestId('bottom-overlay');

      // The overlay-measuring observer is watching the overlay node itself.
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());
      const fire = lookupObserver(overlay)!;

      // Stub the overlay's measured height, then fire the observer as a real
      // resize would. The body's padding-bottom = measured height + the overlay
      // inset gap (12px fallback in jsdom, which computes no custom-property) +
      // the 192px reading gap that keeps the last turn off the composer.
      overlay.getBoundingClientRect = () =>
        ({ height: 120 }) as DOMRect;
      act(() => fire([], fire as unknown as ResizeObserver));

      await waitFor(() =>
        expect(bodyEl().style.paddingBottom).toBe('324px'),
      );
    });

    it('grows the reserve when the overlay grows (composer auto-grow), keeping the tail above it', async () => {
      renderPane();
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());

      overlay.getBoundingClientRect = () => ({ height: 80 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });
      await waitFor(() => expect(bodyEl().style.paddingBottom).toBe('284px'));

      // The composer grows (more lines typed): the overlay is taller, so the
      // reserve grows in lockstep — the last turn stays clear of the input.
      overlay.getBoundingClientRect = () => ({ height: 200 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });
      await waitFor(() => expect(bodyEl().style.paddingBottom).toBe('404px'));
    });

    it('re-sticks the body to the bottom when the overlay grows while sticking', async () => {
      renderPane();
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());

      // Make the body look scrollable and pinned at the bottom (sticking). jsdom
      // reports 0 for layout, so define the scroll geometry by hand.
      const body = bodyEl();
      Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        get: () => 1000,
      });
      Object.defineProperty(body, 'clientHeight', {
        configurable: true,
        get: () => 400,
      });
      // Start pinned to the bottom so stickRef stays true.
      body.scrollTop = 600;
      fireEvent.scroll(body);

      overlay.getBoundingClientRect = () => ({ height: 150 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });

      // The reserve grew (overlay 150 + 12 inset); the measurement re-stuck the
      // body to the new bottom (scrollTop := scrollHeight) so the tail stays
      // visible just above the grown composer.
      await waitFor(() =>
        expect(body.style.paddingBottom).toBe('354px'),
      );
      expect(body.scrollTop).toBe(1000);
    });

    it('does not move the body when the user has scrolled up (not sticking)', async () => {
      renderPane();
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());

      const body = bodyEl();
      Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        get: () => 1000,
      });
      Object.defineProperty(body, 'clientHeight', {
        configurable: true,
        get: () => 400,
      });
      // Scrolled well up: far from the bottom, so stickRef goes false.
      body.scrollTop = 100;
      fireEvent.scroll(body);

      overlay.getBoundingClientRect = () => ({ height: 150 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });

      // Reading scrollback is not yanked to the bottom; only the reserve updates.
      await waitFor(() =>
        expect(body.style.paddingBottom).toBe('354px'),
      );
      expect(body.scrollTop).toBe(100);
    });

    it('holds the reserve and skips the re-scroll while a branch is being composed', async () => {
      // Pressing Thread on selected text sets branchOrigin and
      // makes the overlay taller (the banner renders inside it). Folding that
      // into the reserve and re-scrolling would shift the transcript the instant
      // Thread is pressed — moving the very selection the user is adjusting. So
      // while a branch is pending, the overlay's resize is ignored: the reserve
      // stays put and the body is not re-stuck to the bottom.
      renderPane();
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());

      // Establish a baseline reserve before any branch is pending.
      overlay.getBoundingClientRect = () => ({ height: 80 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });
      await waitFor(() => expect(bodyEl().style.paddingBottom).toBe('284px'));

      // Pin the body to the bottom (sticking) so a re-scroll would be visible.
      const body = bodyEl();
      Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        get: () => 1000,
      });
      Object.defineProperty(body, 'clientHeight', {
        configurable: true,
        get: () => 400,
      });
      body.scrollTop = 600;
      fireEvent.scroll(body);

      // A branch is now pending: the banner grows the overlay.
      act(() =>
        useComposerStore.setState({
          branchOrigin: {
            parentThreadId: MAIN_THREAD_ID,
            semanticParentUuid: 'm-user',
            locatorQuote: 'What is a delta?',
          },
        }),
      );
      overlay.getBoundingClientRect = () => ({ height: 200 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });

      // The grown banner does NOT grow the reserve and does NOT re-stick the
      // body: the banner floats over the transcript tail instead of pushing it.
      expect(body.style.paddingBottom).toBe('284px');
      expect(body.scrollTop).toBe(600);
    });

    it('applies a re-render that grows the overlay in that same commit, before the observer reports it', async () => {
      // Focusing a closed session adds the read-only notice above the composer
      // in the same commit that swaps the transcript. The observer would report
      // the taller overlay only at the next rendering step, and its update would
      // commit later still — so the reserve is re-measured after every commit,
      // and lands with the change that caused it.
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const client = new ApiClient({ baseUrl: 'http://localhost' });
      const active = mockThreads.find((t) => t.id === MAIN_THREAD_ID)!;
      const tree = (readOnly: boolean) => (
        <QueryClientProvider client={queryClient}>
          <ApiProvider client={client}>
            <TranscriptPane
              threads={mockThreads}
              activeThread={active}
              readOnly={readOnly}
            />
          </ApiProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(tree(false));
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());
      overlay.getBoundingClientRect = () => ({ height: 80 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });
      await waitFor(() => expect(bodyEl().style.paddingBottom).toBe('284px'));

      // The notice makes the overlay taller; the observer is NOT fired.
      overlay.getBoundingClientRect = () => ({ height: 136 }) as DOMRect;
      act(() => rerender(tree(true)));

      expect(screen.getByTestId('readonly-notice')).toBeInTheDocument();
      expect(bodyEl().style.paddingBottom).toBe('340px');
    });
    it('sets scroll-padding-bottom to what the overlay covers, so a control scrolled into view clears the composer', async () => {
      renderPane();
      const overlay = await screen.findByTestId('bottom-overlay');
      await waitFor(() => expect(lookupObserver(overlay)).not.toBeNull());

      overlay.getBoundingClientRect = () => ({ height: 120 }) as DOMRect;
      act(() => {
        const fire = lookupObserver(overlay)!;
        fire([], fire as unknown as ResizeObserver);
      });

      // The overlay's height plus the inset gap, without the reading gap.
      await waitFor(() =>
        expect(bodyEl().style.scrollPaddingBottom).toBe('132px'),
      );
    });
  });

  describe('tail cards (question, permission)', () => {
    beforeEach(installControllableResizeObserver);
    afterEach(restoreResizeObserver);

    const permissionNotice = (requestId: number) => ({
      kind: 'permission' as const,
      requestId,
      toolName: 'Bash',
      toolInput: '{"command":"ls"}',
      dismissed: false,
      queued: [],
      pendingCount: 1,
    });

    /** Give the body a scroll geometry (jsdom lays nothing out). */
    function scrollableBody(): HTMLElement {
      const body = bodyEl();
      Object.defineProperty(body, 'scrollHeight', {
        configurable: true,
        get: () => 1000,
      });
      Object.defineProperty(body, 'clientHeight', {
        configurable: true,
        get: () => 400,
      });
      return body;
    }

    function fireTailBlock(): void {
      const block = screen.getByTestId('permission-notice').parentElement;
      const fire = lookupObserver(block);
      expect(fire).not.toBeNull();
      act(() => fire!([], fire as unknown as ResizeObserver));
    }

    it('brings a newly arrived card into view even when a scroll event disarmed stick', async () => {
      // A card can arrive in the same frame as the overlay shrinking, whose
      // padding change clamps scrollTop; the scroll event of that clamp is read
      // after the card grew the body and so disarms stick, as a user scroll
      // away would. The card's arrival reveals it regardless.
      renderPane();
      await screen.findByTestId('bottom-overlay');
      const body = scrollableBody();
      body.scrollTop = 100;
      fireEvent.scroll(body);

      act(() =>
        useLiveStore.setState({
          notices: { [SESSION_ID]: [permissionNotice(7)] },
        }),
      );
      await screen.findByTestId('permission-notice');
      fireTailBlock();

      expect(body.scrollTop).toBe(1000);
    });

    it('follows a card that changes size only while sticking', async () => {
      act(() =>
        useLiveStore.setState({
          notices: { [SESSION_ID]: [permissionNotice(7)] },
        }),
      );
      renderPane();
      await screen.findByTestId('permission-notice');
      const body = scrollableBody();
      // The card was pending at mount, so its first observation only follows
      // the tail, which the freshly mounted pane is sticking to.
      fireTailBlock();
      expect(body.scrollTop).toBe(1000);

      // The user scrolls up to read; the card then grows (an inline error).
      body.scrollTop = 100;
      fireEvent.scroll(body);
      fireTailBlock();

      expect(body.scrollTop).toBe(100);
    });

    it('keeps a question card mounted while a permission card comes and goes beside it, and reveals only the arrival', async () => {
      // A question can be blocked by a permission request in the same session;
      // the card's half-made selections and inline error must survive the
      // permission card arriving and leaving.
      const question = {
        kind: 'question' as const,
        requestId: 3,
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
      };
      act(() =>
        useLiveStore.setState({ notices: { [SESSION_ID]: [question] } }),
      );
      renderPane();
      const card = await screen.findByTestId('question-card');
      const body = scrollableBody();
      const block = card.parentElement;
      act(() => lookupObserver(block)!([], {} as ResizeObserver));

      body.scrollTop = 100;
      fireEvent.scroll(body);
      act(() =>
        useLiveStore.setState({
          notices: { [SESSION_ID]: [question, permissionNotice(7)] },
        }),
      );
      await screen.findByTestId('permission-notice');
      // A request not shown before is an arrival, revealed even though the user
      // had scrolled away.
      fireTailBlock();
      expect(body.scrollTop).toBe(1000);
      expect(screen.getByTestId('question-card')).toBe(card);

      // The user scrolls up to read again; the permission request is then
      // answered elsewhere (in the terminal, say). A card going is not an
      // arrival, so the reader is left where they are.
      body.scrollTop = 100;
      fireEvent.scroll(body);
      act(() =>
        useLiveStore.setState({ notices: { [SESSION_ID]: [question] } }),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('permission-notice')).toBeNull(),
      );
      expect(screen.getByTestId('question-card')).toBe(card);
      act(() => lookupObserver(block)!([], {} as ResizeObserver));
      expect(body.scrollTop).toBe(100);
    });
  });
});
