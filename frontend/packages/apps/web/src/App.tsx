import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Button } from '@delta/ui-kit';
import { ApiProvider } from './data/apiContext';
import { AuthGate } from './features/auth/AuthGate';
import type { AuthState } from './features/auth/establishAuth';
import { LaunchTrustRegion } from './features/launch-trust/LaunchTrustRegion';
import { NotificationRegion } from './features/notifications/NotificationRegion';
import { ErasedGate } from './features/settings/storage/ErasedGate';
import { WorkspaceScreen } from './features/workspace/WorkspaceScreen';
import { ThemeProvider } from './hooks/themeContext';
import { VisualEffectsProvider } from './hooks/visualEffectsContext';
import { reportingCaches } from './reporting/entryPoints';
import { RegionFrame } from './reporting/RegionFrame';
import { isMacosShell } from './shell';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    ...reportingCaches(),
    defaultOptions: {
      queries: {
        // The live channel drives freshness via cache invalidation, so we do
        // not also poll. Retries are off because a 404 means "no session yet".
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  });
}

const queryClient = createQueryClient();

/** Full-screen fallback for the app-wide error boundary. */
function AppCrash() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 bg-surface-elevated text-secondary text-fg-muted">
      <p>Something went wrong.</p>
      <p className="text-caption text-fg-subtle">
        The app hit an unexpected error. Reload the page to recover.
      </p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => window.location.reload()}
      >
        Reload
      </Button>
    </div>
  );
}

/**
 * The strip the macOS shell's transparent title bar sits over. It only
 * reserves the space, showing the root's background under the native bar; the
 * shell handles the clicks there. Its height is `--shell-top-inset`, which the
 * shell sets.
 */
function ShellTitleBarStrip() {
  return (
    <div
      aria-hidden="true"
      data-testid="shell-title-bar"
      className="pointer-events-none h-(--shell-top-inset) shrink-0"
    />
  );
}

/**
 * The app. `auth` is how the page stood with the server's bearer token at
 * boot (`establishAuth`, run by `main.tsx`); without a token the server
 * accepts, only the screen asking for a new link is shown.
 */
export function App({ auth }: { auth: AuthState }) {
  return (
    // App-wide catch-all: a crash in a provider, or outside every region's own
    // frame, degrades to a recoverable notice instead of a blank page.
    <RegionFrame name="region.app" loading={null} crashed={() => <AppCrash />}>
      <QueryClientProvider client={queryClient}>
        <AuthGate initial={auth}>
          {(onUnauthorized) => (
            <ApiProvider onUnauthorized={onUnauthorized}>
              {/* ThemeProvider owns the singleton subscription to the active theme:
              it drives <html data-theme="...">, the matchMedia listener for the
              'system' preference, and the localStorage write — so any consumer
              (settings picker, xterm bridge) reads the same shared state. */}
              <ThemeProvider>
                {/* Mirrors ThemeProvider: derives the effective rich/flat look from
                the persisted visual-effects setting plus the environment and
                stamps <html data-effects="…"> so the decorative CSS gates. */}
                <VisualEffectsProvider>
                  <div className="flex h-full flex-col bg-surface-elevated text-fg">
                    {isMacosShell() && <ShellTitleBarStrip />}
                    {/* Once Settings → Storage erases everything, the server has
                    stopped: the gate swaps the workspace (and its live
                    channels' reconnection UI) for the static report. */}
                    <ErasedGate>
                      <div className="min-h-0 flex-1">
                        <WorkspaceScreen />
                      </div>
                      {/* App-wide snackbar, for failures and for outcomes the user
                      asked for alike. Rendered as a fixed overlay
                      outside the workspace layout so a bottom-anchored
                      notification never affects transcript scrolling. */}
                      <NotificationRegion />
                      {/* The launch-trust confirmation a new worktree session
                      may ask before it launches; mounted once so the
                      composer's Send and a failed session's Retry share it. */}
                      <LaunchTrustRegion />
                    </ErasedGate>
                  </div>
                </VisualEffectsProvider>
              </ThemeProvider>
            </ApiProvider>
          )}
        </AuthGate>
      </QueryClientProvider>
    </RegionFrame>
  );
}
