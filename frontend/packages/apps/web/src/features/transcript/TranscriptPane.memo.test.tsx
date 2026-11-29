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
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setupServer } from 'msw/node';
import {
  MAIN_THREAD_ID,
  createHandlers,
  mockThreads,
} from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import { ApiProvider } from '../../data/apiContext';
import { NEW_SESSION_FOCUS, useNavStore } from '../../store/navStore';
import { useLiveStore } from '../../store/liveStore';
import { useComposerStore } from '../../store/composerStore';
import type { MessageItemProps } from './MessageItem';
import { resetTimelineExpandedForTests } from './useTimelineExpanded';
import { TranscriptPane } from './TranscriptPane';

// Capture every props object TranscriptPane hands the message rows. A stub
// MessageItem replaces the real component so we can assert the parent's prop
// identities directly, without the heavy Markdown / Collapsible subtree
// re-rendering on every probe. The stub renders a placeholder so the parent's
// keyed list still mounts in order.
const capturedProps: MessageItemProps[] = [];
vi.mock('./MessageItem', () => ({
  MessageItem: (props: MessageItemProps) => {
    capturedProps.push(props);
    return (
      <div
        data-testid="message-item-stub"
        data-message-uuid={props.message.uuid}
      />
    );
  },
}));

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPane(threads = mockThreads, activeThreadId = MAIN_THREAD_ID) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  const active = threads.find((t) => t.id === activeThreadId)!;
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <TranscriptPane
          threads={threads}
          activeThread={active}
          readOnly={false}
        />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('TranscriptPane message-row prop stability', () => {
  beforeEach(() => {
    capturedProps.length = 0;
    useNavStore.setState({
      activeThreadId: MAIN_THREAD_ID,
      focusedSessionId: NEW_SESSION_FOCUS,
      preNewSessionFocus: null,
    });
    useLiveStore.setState({
      sending: [],
      localSends: {},
      spawns: [],
      notices: {},
      streamingMessages: {},
      runningSubagents: {},
    });
    useComposerStore.setState({
      drafts: {},
      branchOrigin: null,
      newSessionWorkdir: null,
      workdirDialogOpen: false,
    });
    // Reset the timeline-expanded cache so this test starts from the
    // default collapsed state regardless of which case ran before. The
    // localStorage clear avoids any stale per-session key bleeding in.
    window.localStorage.clear();
    resetTimelineExpandedForTests();
  });

  it('hands the message rows the same props across a branch-chip hover', async () => {
    // Branch-chip hover sets the local `hoveredBranchTitle` state, which is the
    // canonical "unrelated state churns, parent re-renders" probe. Every prop
    // the parent hands a row must keep its identity across the hover (`===`),
    // so MessageItem's React.memo shallow compare bails out.
    renderPane();

    // Wait until the transcript has mounted with at least one stub message item.
    await waitFor(() => {
      expect(
        screen.getAllByTestId('message-item-stub').length,
      ).toBeGreaterThan(0);
    });

    const firstUuid = capturedProps[0].message.uuid;
    const before = capturedProps[0];
    const mountCount = capturedProps.length;

    // Drive an unrelated state update on TranscriptPane: hover over the branch
    // chip the mock dataset already sprouts in the main thread. This sets
    // `hoveredBranchTitle` and re-renders the pane without touching the active
    // thread, the messages, or the pairing.
    const chip = await screen.findByRole('button', { name: /^Enter / });
    fireEvent.mouseEnter(chip);

    // The stub is not memoized, so the hover re-render captures fresh props
    // objects; their contents must be the very same values as before.
    await waitFor(() => {
      expect(capturedProps.length).toBeGreaterThan(mountCount);
    });
    const after = [...capturedProps]
      .reverse()
      .find((props) => props.message.uuid === firstUuid)!;
    expect(after).not.toBe(before);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const key of Object.keys(before) as (keyof MessageItemProps)[]) {
      expect(after[key]).toBe(before[key]);
    }
  });
});
