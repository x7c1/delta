import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ApiClient } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type {
  AgentSettingsConfirmation as PendingAgentSettings,
  ConfirmAgentSettingsRequest,
} from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { AgentSettingsConfirmation } from './AgentSettingsConfirmation';

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SESSION = 'sess-1' as SessionId;

const DIFF = [
  'diff --git a/.mcp.json b/.mcp.json',
  '@@ -0,0 +1 @@',
  '+{ "mcpServers": { "x": {} } }',
].join('\n');

const PENDING: PendingAgentSettings = {
  branch: 'feature/tools',
  commit: 'c0ffee1234',
  agent_config_changes: [
    { path: '.mcp.json', diff: DIFF, diff_truncated: false },
    { path: 'CLAUDE.md', diff: '', diff_truncated: true },
  ],
};

/** Render the confirmation, recording what each endpoint was sent. */
function renderConfirmation(status = 204) {
  const confirmed: ConfirmAgentSettingsRequest[] = [];
  const refused: string[] = [];
  server.use(
    http.post('*/api/sessions/:id/agent-settings/confirm', async ({ request, params }) => {
      expect(params.id).toBe(SESSION);
      confirmed.push((await request.json()) as ConfirmAgentSettingsRequest);
      return status === 204
        ? new HttpResponse(null, { status })
        : HttpResponse.json(
            { error: 'not waiting', code: 'agent_settings_not_awaited' },
            { status },
          );
    }),
    http.post('*/api/sessions/:id/agent-settings/refuse', ({ params }) => {
      refused.push(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    http.get('*/api/sessions', () =>
      HttpResponse.json({ sessions: [], next_cursor: null }),
    ),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
        <AgentSettingsConfirmation sessionId={SESSION} confirmation={PENDING} />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { confirmed, refused };
}

describe('AgentSettingsConfirmation', () => {
  it('shows the branch, every changed path with its diff, and the commit', () => {
    renderConfirmation();

    const notice = screen.getByTestId('agent-settings-confirmation');
    expect(notice).toHaveTextContent('feature/tools');
    expect(
      screen.getAllByTestId('agent-settings-path').map((el) => el.textContent),
    ).toEqual(['.mcp.json', 'CLAUDE.md']);
    expect(screen.getByTestId('agent-settings-diff').textContent).toBe(DIFF);
    expect(notice).toHaveTextContent('The diff is too large to show.');
    expect(notice).toHaveTextContent('c0ffee1234');
  });

  it('Start confirms with the commit shown', async () => {
    const { confirmed, refused } = renderConfirmation();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(confirmed).toEqual([{ commit: 'c0ffee1234' }]));
    expect(refused).toEqual([]);
  });

  it("Don't start refuses", async () => {
    const { confirmed, refused } = renderConfirmation();

    fireEvent.click(screen.getByRole('button', { name: "Don't start" }));

    await waitFor(() => expect(refused).toEqual([SESSION]));
    expect(confirmed).toEqual([]);
  });

  it('says so when the session no longer waits', async () => {
    renderConfirmation(409);

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(await screen.findByTestId('agent-settings-error')).toHaveTextContent(
      'no longer waiting',
    );
  });
});
