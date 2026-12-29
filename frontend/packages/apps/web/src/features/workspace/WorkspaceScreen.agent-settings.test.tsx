/**
 * A starting session that waits for the user to confirm the agent settings
 * its branch changes: its screen shows them, with Start and Don't start.
 *
 * Shared fixtures live in WorkspaceScreen.testkit.tsx.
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
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { MAIN_THREAD_ID, SESSION_ID } from '@delta/api-mocks';
import type { ConfirmAgentSettingsRequest } from '@delta/wire-gen';
import { useNavStore } from '../../store/navStore';
import {
  renderScreen,
  resetWorkspaceState,
  server,
  singleSessionList,
  stubMatchMedia,
} from './WorkspaceScreen.testkit';

vi.mock('../../data/useSessionEvents', () => ({
  useSessionEvents: () => {},
}));
vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: () => <div data-testid="terminal-pane" />,
}));
vi.mock('../comms/CommsLogPane', () => ({
  CommsLogPane: () => <div data-testid="comms-pane" />,
}));

beforeAll(stubMatchMedia);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const DIFF = '@@ -0,0 +1 @@\n+{ "hooks": { "Stop": [] } }';

/** List one Claude session starting on `feature/x`, waiting on its settings. */
function listWaitingSession() {
  const listed = singleSessionList(SESSION_ID, 'claude', MAIN_THREAD_ID, {
    open: false,
    status: 'spawning',
  });
  const list = {
    ...listed,
    sessions: [
      {
        ...listed.sessions[0],
        agent_settings_confirmation: {
          branch: 'feature/x',
          commit: 'c0ffee1234',
          agent_config_changes: [
            { path: '.claude/settings.json', diff: DIFF, diff_truncated: false },
          ],
        },
      },
    ],
  };
  server.use(http.get('*/api/sessions', () => HttpResponse.json(list)));
}

describe('WorkspaceScreen: a session waiting on its branch agent settings', () => {
  beforeEach(() => {
    resetWorkspaceState();
    useNavStore.setState({ focusedSessionId: SESSION_ID });
  });

  it('shows the diff, and Start confirms with the commit shown', async () => {
    const confirmed: ConfirmAgentSettingsRequest[] = [];
    server.use(
      http.post('*/api/sessions/:id/agent-settings/confirm', async ({ request }) => {
        confirmed.push((await request.json()) as ConfirmAgentSettingsRequest);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    listWaitingSession();
    renderScreen();

    const notice = await screen.findByTestId('agent-settings-confirmation');
    expect(notice).toHaveTextContent('feature/x');
    expect(screen.getByTestId('agent-settings-diff').textContent).toBe(DIFF);

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(confirmed).toEqual([{ commit: 'c0ffee1234' }]));
  });

  it("Don't start refuses", async () => {
    const refused: string[] = [];
    server.use(
      http.post('*/api/sessions/:id/agent-settings/refuse', ({ params }) => {
        refused.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    listWaitingSession();
    renderScreen();

    await screen.findByTestId('agent-settings-confirmation');
    fireEvent.click(screen.getByRole('button', { name: "Don't start" }));
    await waitFor(() => expect(refused).toEqual([SESSION_ID]));
  });
});
