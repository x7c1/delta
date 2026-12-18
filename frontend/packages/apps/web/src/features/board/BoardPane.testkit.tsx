import { vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SESSION_ID } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { Board, BoardChangeAuthor } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { applySessionEvent } from '../../data/applySessionEvent';
import { BoardPane } from './BoardPane';

/**
 * What the board pane's tests share: a board to show, the browser APIs jsdom
 * lacks, rendering the pane against the mock backend, and delivering the
 * `board_changed` event `/ws` would.
 */

/**
 * A board of one node per label (`n0`, `n1`, …), the first with a note, and
 * an edge between each two in turn (`e0`, `e1`, …), the first labelled.
 */
export function board(id: string, title: string, labels: string[]): Board {
  return {
    id,
    title,
    nodes: labels.map((label, index) => ({
      id: `n${index}`,
      label,
      note: index === 0 ? `about ${label}` : null,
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
