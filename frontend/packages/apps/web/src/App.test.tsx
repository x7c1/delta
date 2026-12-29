import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClient } from '@delta/api-client';
import { App } from './App';
import { confirmLaunchTrust } from './features/launch-trust/confirmLaunchTrust';
import { consoleSink } from './reporting/consoleSink';
import { MACOS_SHELL } from './shell';
import { useNotificationStore } from './store/notificationStore';

vi.mock('./reporting/consoleSink', () => ({ consoleSink: vi.fn() }));

/** The parts of the app that throw when rendered. */
const crashing = vi.hoisted(() => new Set<string>());
function crashIf(part: string) {
  if (crashing.has(part)) {
    throw new Error(`${part} crashed`);
  }
}

// The workspace itself is irrelevant here; only the root around it is.
vi.mock('./features/workspace/WorkspaceScreen', () => ({
  WorkspaceScreen: () => {
    crashIf('workspace');
    return <div data-testid="workspace" />;
  },
}));
vi.mock('./hooks/themeContext', async (original) => {
  const actual = await original<typeof import('./hooks/themeContext')>();
  return {
    ...actual,
    ThemeProvider: (props: Parameters<typeof actual.ThemeProvider>[0]) => {
      crashIf('theme');
      return <actual.ThemeProvider {...props} />;
    },
  };
});
vi.mock('./features/notifications/NotificationSnackbar', async (original) => {
  const actual =
    await original<typeof import('./features/notifications/NotificationSnackbar')>();
  return {
    NotificationSnackbar: () => {
      crashIf('notifications');
      return <actual.NotificationSnackbar />;
    },
  };
});
vi.mock('./features/launch-trust/LaunchTrustDialog', async (original) => {
  const actual =
    await original<typeof import('./features/launch-trust/LaunchTrustDialog')>();
  const { useLaunchTrustStore } = await import('./features/launch-trust/launchTrustStore');
  return {
    LaunchTrustDialog: () => {
      // As a crash in what it draws would: only while it asks something.
      if (useLaunchTrustStore((state) => state.pending) !== null) {
        crashIf('launch-trust');
      }
      return <actual.LaunchTrustDialog />;
    },
  };
});

describe('App title-bar inset', () => {
  afterEach(() => {
    delete document.documentElement.dataset.shell;
  });

  it('reserves the title-bar strip above the workspace in the macOS shell', () => {
    document.documentElement.dataset.shell = MACOS_SHELL;
    render(<App auth={{ kind: 'ready' }} />);

    const strip = screen.getByTestId('shell-title-bar');
    expect(strip).toHaveClass('h-(--shell-top-inset)');
    expect(strip).toHaveAttribute('aria-hidden', 'true');
    // The strip comes first in the root column, so the workspace is laid out
    // below it rather than under the native title bar.
    expect(
      strip.compareDocumentPosition(screen.getByTestId('workspace')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('reserves nothing outside the macOS shell', () => {
    render(<App auth={{ kind: 'ready' }} />);

    expect(screen.getByTestId('workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('shell-title-bar')).not.toBeInTheDocument();
  });
});

describe('App crash', () => {
  beforeEach(() => {
    vi.mocked(consoleSink).mockClear();
    // React writes a caught crash to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    crashing.clear();
    useNotificationStore.setState({ notifications: [] });
    vi.restoreAllMocks();
  });

  /** The operations reported so far. */
  const reported = () =>
    vi.mocked(consoleSink).mock.calls.map(([{ operation }]) => operation);

  it.each(['workspace', 'theme'])(
    'shows a notice offering a reload when the %s crashes',
    (part) => {
      crashing.add(part);
      render(<App auth={{ kind: 'ready' }} />);

      expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
      expect(reported()).toEqual(['region.app']);
    },
  );

  it('shows nothing in place of crashed notifications, until they change', () => {
    crashing.add('notifications');
    render(<App auth={{ kind: 'ready' }} />);

    expect(screen.getByTestId('workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
    expect(reported()).toEqual(['region.notifications']);

    crashing.clear();
    act(() => useNotificationStore.getState().showError('It failed'));
    expect(screen.getByText('It failed')).toBeInTheDocument();
  });

  it('answers a crashed launch-trust confirmation as cancelled, and asks the next', async () => {
    const client = new ApiClient({ baseUrl: 'http://localhost' });
    vi.spyOn(client, 'checkLaunchTrust').mockResolvedValue({
      needs_confirmation: true,
      repository_untrusted: true,
      commit: 'abc123',
      agent_config_changes: [],
    });
    const launch = () =>
      confirmLaunchTrust(client, {
        workdir: '/work',
        launchOptionIds: [],
        provider: 'claude',
        worktree: { start_point: { kind: 'remote_branch', name: 'feature' } },
        pullRequestNumber: null,
      });
    render(<App auth={{ kind: 'ready' }} />);
    crashing.add('launch-trust');

    // What waits for the answer is the send: it goes out only on `proceed`.
    await act(async () => {
      await expect(launch()).resolves.toEqual({ proceed: false });
    });

    expect(
      screen.getByText('The launch-trust confirmation could not be displayed.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('workspace')).toBeInTheDocument();
    expect(reported()).toEqual(['region.launch-trust']);
    // The question is gone, so there is nothing to try again.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();

    const again = launch();
    expect(await screen.findByTestId('region-notice')).toBeInTheDocument();
    await expect(again).resolves.toEqual({ proceed: false });

    // Asked while the notice is still up.
    crashing.clear();
    const next = launch();
    await userEvent.click(await screen.findByTestId('launch-trust-accept'));
    await expect(next).resolves.toEqual({
      proceed: true,
      confirmedCommit: 'abc123',
      repositoryTrustConfirmed: false,
    });
    expect(screen.queryByTestId('region-notice')).not.toBeInTheDocument();
  });
});
