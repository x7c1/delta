import { defineConfig, devices } from '@playwright/test';
import { storageStateWithToken } from './e2e-fake/support/endpoints';

/**
 * Playwright config for the real-claude canary smoke: the real frontend
 * against the REAL backend, whose spawned claude is the REAL `claude` CLI.
 * Nothing in the loop is scripted — this is the lane that checks the upstream
 * contract the fake-claude suite re-enacts (`playwright.fake.config.ts`)
 * against reality. It consumes the local user's Claude subscription quota, so
 * it runs locally on demand (`make e2e-real-claude`), never in CI.
 *
 * The backend is booted by `scripts/e2e-real-claude.sh` (the `make e2e-real-claude` entry
 * point), which owns the temp database, the per-run tmux socket, and
 * teardown. This config only starts the Vite dev server, proxied to that
 * backend via DELTA_PORT (see vite.config.ts).
 */

// Dedicated ports so the suite never collides with `make dev` (5173/7878),
// the mock e2e suite (5199), or the fake suite (5198/7899).
const PORT = Number(process.env.E2E_REAL_PORT ?? 5197);
const BACKEND_PORT = Number(process.env.E2E_REAL_BACKEND_PORT ?? 7897);
// The bearer token the script fixed for its backend (`DELTA_AUTH_TOKEN` there).
const AUTH_TOKEN = process.env.E2E_REAL_AUTH_TOKEN ?? 'delta-e2e-real-auth-token';

export default defineConfig({
  testDir: './e2e-real',
  // A subdirectory of its own, like the other two suites, so running this one
  // never empties their output (see playwright.config.ts).
  outputDir: 'test-results/e2e-real',
  forbidOnly: !!process.env.CI,
  // Real-claude responses are non-deterministic and the loop crosses a live
  // model; allow exactly one retry per canary for flakiness.
  retries: 1,
  // One worker, serial: every spec talks to the one shared backend and each
  // real session costs quota.
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  // A real turn includes model latency; give each spec room without letting a
  // wedged run hang forever.
  timeout: 120_000,
  // Same expect timeout as the fake lane, for the reasons given in
  // `playwright.fake.config.ts`: every observable sits at the end of a real
  // multi-hop loop, and the shared helpers (`e2e-fake/support/app.ts`) rely
  // on it for their waits.
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The page starts out holding the backend's token, where the app keeps
    // the token it trades a one-time code for, so the smoke opens `/` as is.
    storageState: storageStateWithToken(`http://localhost:${PORT}`, AUTH_TOKEN),
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // `--bypass-lock`: the ports above keep this dev server apart from
    // `make dev`'s and `make mock`'s, but Vite refuses a second dev process for
    // the same project unless told not to.
    command: `pnpm exec vite --port ${PORT} --strictPort --bypass-lock`,
    env: { DELTA_PORT: String(BACKEND_PORT) },
    url: `http://localhost:${PORT}`,
    // Never adopt a stray server on the port: it could be a mock-mode one (no
    // backend behind it) and the suite would silently test the wrong thing.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
