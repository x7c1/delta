/**
 * Sending a new session in a repository picked from GitHub, which Delta has no
 * clone of: the send names `repository`, after the launch-trust question for
 * the repository; cancelling the question sends nothing.
 *
 * Shared fixtures live in Composer.testkit.tsx.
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
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { ApiClient } from '@delta/api-client';
import type {
  LaunchTrustRequest,
  LaunchTrustResponse,
  SendRequest,
} from '@delta/wire-gen';
import { ApiProvider } from '../../data/apiContext';
import { useComposerStore } from '../../store/composerStore';
import { LaunchTrustDialog } from '../launch-trust/LaunchTrustDialog';
import { useLaunchTrustStore } from '../launch-trust/launchTrustStore';
import { Composer } from './Composer';
import { resetComposerState, server } from './Composer.testkit';

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const UNTRUSTED: LaunchTrustResponse = {
  needs_confirmation: true,
  repository_untrusted: true,
  commit: null,
  agent_config_changes: [],
};

const TRUSTED: LaunchTrustResponse = {
  needs_confirmation: false,
  repository_untrusted: false,
  commit: null,
  agent_config_changes: [],
};

/**
 * Answer the launch-trust check with `check`, record its requests and every
 * send body, pick `x7c1/big` from GitHub, and press Send in the new-session
 * composer.
 */
function sendFromRepository(check: LaunchTrustResponse) {
  const checks: LaunchTrustRequest[] = [];
  const sends: SendRequest[] = [];
  server.use(
    http.post('*/api/launch-trust', async ({ request }) => {
      checks.push((await request.json()) as LaunchTrustRequest);
      return HttpResponse.json(check);
    }),
    http.post('*/api/sends', async ({ request }) => {
      sends.push((await request.json()) as SendRequest);
      return HttpResponse.json(
        {
          send: {
            id: 7,
            session_id: 'sess-new',
            thread_id: 70,
            semantic_parent_uuid: null,
            text: 'read the README',
            locator_quote: null,
            status: 'queued',
            matched_uuid: null,
            created_at: '2026-01-01T00:00:00Z',
          },
        },
        { status: 201 },
      );
    }),
  );
  useComposerStore.getState().setNewSessionRepository({
    owner: 'x7c1',
    name: 'big',
    diskUsageKb: 1_887_437,
    hasLocalClone: false,
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiProvider client={new ApiClient({ baseUrl: 'http://localhost' })}>
        <Composer mode={{ kind: 'new-session' }} />
        <LaunchTrustDialog />
      </ApiProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'read the README' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  return { checks, sends };
}

describe('Composer: a session in a repository from GitHub', () => {
  beforeEach(() => {
    resetComposerState();
    useLaunchTrustStore.setState({ pending: null });
  });

  it('asks whether to trust the repository, then sends `repository` with the confirmation', async () => {
    const { checks, sends } = sendFromRepository(UNTRUSTED);

    const dialog = await screen.findByTestId('launch-trust-dialog');
    expect(checks).toEqual([
      {
        repository: { owner: 'x7c1', name: 'big' },
        start_point: { kind: 'head' },
        provider: 'claude',
      },
    ]);
    expect(dialog.textContent).toContain('has not been trusted');
    expect(sends).toHaveLength(0);

    fireEvent.click(screen.getByTestId('launch-trust-accept'));

    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toEqual({
      new_session: true,
      text: 'read the README',
      repository: { owner: 'x7c1', name: 'big' },
      repository_trust_confirmed: true,
    });
  });

  it('sends nothing and keeps the draft when the question is cancelled', async () => {
    const { sends } = sendFromRepository(UNTRUSTED);

    await screen.findByTestId('launch-trust-dialog');
    fireEvent.click(screen.getByTestId('launch-trust-cancel'));

    await waitFor(() =>
      expect(screen.queryByTestId('launch-trust-dialog')).toBeNull(),
    );
    expect(sends).toHaveLength(0);
    expect(screen.getByRole('textbox')).toHaveValue('read the README');
  });

  it('sends `repository` without asking when the repository is trusted', async () => {
    const { sends } = sendFromRepository(TRUSTED);

    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toEqual({
      new_session: true,
      text: 'read the README',
      repository: { owner: 'x7c1', name: 'big' },
    });
    expect(screen.queryByTestId('launch-trust-dialog')).toBeNull();
  });
});
