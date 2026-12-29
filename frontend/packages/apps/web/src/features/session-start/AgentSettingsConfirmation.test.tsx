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
import { createHandlers } from '@delta/api-mocks';
import { ApiClient } from '@delta/api-client';
import type { AgentSettingsConfirmation as PendingConfirmation } from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { AgentSettingsConfirmation } from './AgentSettingsConfirmation';

const server = setupServer(...createHandlers());

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SESSION = 'sess-repository';

const CONFIRMATION: PendingConfirmation = {
  branch: 'fix/obscure',
  commit: '4f1c2e9',
  agent_config_changes: [
    {
      path: '.claude/settings.json',
      diff: 'diff --git a/.claude/settings.json b/.claude/settings.json\n+  "hooks": {}',
      diff_truncated: false,
    },
    { path: 'CLAUDE.md', diff: '', diff_truncated: true },
  ],
};

/** Record each agent-settings answer the server receives, and answer 204. */
function recordAnswers(): { url: string; body: unknown }[] {
  const answers: { url: string; body: unknown }[] = [];
  const record = async ({ request }: { request: Request }) => {
    const text = await request.text();
    answers.push({
      url: new URL(request.url).pathname,
      body: text === '' ? null : JSON.parse(text),
    });
    return new HttpResponse(null, { status: 204 });
  };
  server.use(
    http.post('*/api/sessions/:id/agent-settings/confirm', record),
    http.post('*/api/sessions/:id/agent-settings/refuse', record),
  );
  return answers;
}

function renderConfirmation() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <AgentSettingsConfirmation
          sessionId={SESSION}
          confirmation={CONFIRMATION}
        />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('AgentSettingsConfirmation', () => {
  it('shows the branch, every changed path with its diff, and the commit', () => {
    renderConfirmation();

    const question = screen.getByTestId('agent-settings-confirmation');
    expect(question).toHaveTextContent('The branch fix/obscure changes agent configuration');
    expect(
      screen.getAllByTestId('agent-config-path').map((el) => el.textContent),
    ).toEqual(['.claude/settings.json', 'CLAUDE.md']);
    expect(screen.getByTestId('agent-config-diff')).toHaveTextContent(
      '"hooks": {}',
    );
    expect(question).toHaveTextContent('The diff is too large to show.');
    expect(question).toHaveTextContent('Commit 4f1c2e9.');
    expect(question).toHaveTextContent(
      "Don't start ends this session without running it, keeping what you wrote.",
    );
  });

  it('Start confirms the commit shown', async () => {
    const answers = recordAnswers();
    renderConfirmation();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    await waitFor(() =>
      expect(answers).toEqual([
        {
          url: `/api/sessions/${SESSION}/agent-settings/confirm`,
          body: { commit: '4f1c2e9' },
        },
      ]),
    );
  });

  it("Don't start refuses", async () => {
    const answers = recordAnswers();
    renderConfirmation();

    fireEvent.click(screen.getByRole('button', { name: "Don't start" }));

    await waitFor(() =>
      expect(answers).toEqual([
        { url: `/api/sessions/${SESSION}/agent-settings/refuse`, body: null },
      ]),
    );
  });

  it('says so when the session no longer waits for this confirmation', async () => {
    server.use(
      http.post('*/api/sessions/:id/agent-settings/confirm', () =>
        HttpResponse.json(
          {
            error: 'the session waits for no agent-settings confirmation',
            code: 'agent_settings_not_awaited',
          },
          { status: 409 },
        ),
      ),
    );
    renderConfirmation();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(
      await screen.findByTestId('agent-settings-confirmation-error'),
    ).toHaveTextContent('the session waits for no agent-settings confirmation');
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  });
});
