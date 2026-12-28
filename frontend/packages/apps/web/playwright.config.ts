import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the headless end-to-end suite. The suite drives the web
 * app in mock mode (`VITE_API_MOCK=1`): MSW serves the REST surface from
 * fixtures and a fake event source replays a scripted `SessionEvent` sequence,
 * so the whole UI runs with no backend and is fully deterministic.
 *
 * Workspace libraries must be built first (`pnpm -r build`) so the dev server
 * can resolve them; the `webServer` below only launches Vite in mock mode.
 */

// The suite spins up its own mock-mode Vite server. `E2E_PORT` overrides the
// default so a run can avoid colliding with a real-backend dev server that may
// already hold 5173 (in which case `reuseExistingServer` would otherwise reuse
// the wrong, non-mock server).
const PORT = Number(process.env.E2E_PORT ?? 5173);

export default defineConfig({
  testDir: './e2e',
  // Playwright empties its outputDir at the start of every run. The default
  // (`test-results/`) is shared with the fake-mode suite, so under
  // `make -j check` — both suites at once — whichever started second would
  // wipe the other's traces and preserved backend logs mid-run. Each suite
  // therefore owns a subdirectory of its own (CI still uploads the parent).
  outputDir: 'test-results/e2e',
  // Deterministic mock mode: fail fast on any flake rather than masking it.
  forbidOnly: !!process.env.CI,
  retries: 0,
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // In CI, retain a full Playwright trace for any failing test so a failure
    // that does not reproduce locally is still diagnosable after the runner is
    // gone (the CI workflow uploads test-results/ on failure). retries stays 0
    // (see above), so a flake surfaces as a red run rather than being retried
    // away — retain-on-failure captures the trace on the failing run itself,
    // no retry needed. Local runs keep trace off so no unconsumed trace
    // artifacts are written.
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // `--bypass-lock`: the fake-mode suite's dev server runs beside this one
    // under `make -j4 check`, on a port of its own, and Vite refuses a second
    // dev process for the same project unless told not to.
    command: `pnpm exec vite --port ${PORT} --strictPort --bypass-lock`,
    env: { VITE_API_MOCK: '1' },
    url: `http://localhost:${PORT}`,
    // Default to a fresh server every run so a stray process on the port is
    // never adopted — in particular a live `make dev` (real backend) on 5173,
    // which the suite cannot tell apart from its own mock build and would
    // otherwise drive, sending real prompts to `claude`. Opt back in with
    // E2E_REUSE=1 to reuse an already-running mock server for fast iteration.
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 120_000,
  },
});
