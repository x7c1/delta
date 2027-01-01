/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { bundleBudget } from './bundle-budget.ts';
import { NPM_LICENSES_FILE } from './licenses/npmLicensesFile.ts';
import { pageBuild } from './page-build.ts';
import { workerPackages } from './licenses/workerPackages.ts';
import { workspaceSourceMaps } from './source-maps/workspaceSourceMaps.ts';

// The Delta server the dev server proxies to. DELTA_PORT lets a non-default
// backend be targeted — used by the fake-mode e2e suite, which boots its
// backend on a dedicated port so it never collides with `make dev`.
const backendPort = process.env.DELTA_PORT ?? '7878';

// No credential is put in the page this dev server serves: anything that can
// reach the port can request it. The page is opened at a URL carrying a
// one-time code in its fragment (`scripts/dev.sh` prints one, and `delta-server
// open-url --origin <this server's origin>` prints another), and trades it for
// the backend's bearer token through `POST /api/auth/exchange`, which the
// `/api` proxy below forwards (see `src/features/auth/`).

// Content-Security-Policy, mirrored from the <meta http-equiv> in index.html
// (keep the two in sync). The <meta> tag is the primary control that protects
// the served document; this dev response header covers the header path during
// `make dev` and, unlike a <meta> CSP, actually enforces `frame-ancestors`.
// See index.html for the per-directive rationale.
const contentSecurityPolicy =
  "default-src 'self'; base-uri 'self'; img-src 'self' data:; " +
  "font-src 'self' data:; connect-src 'self'; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'";

// Delta's bundle budget for each JavaScript chunk, in kB. It replaces Vite's
// 500 kB default, a public-web heuristic for code sent over the network where
// first paint matters and some code may never run. Neither premise holds here:
// delta-server and the desktop app serve the SPA from 127.0.0.1 with immutable
// caching, so ~1 MB loads in milliseconds, and the terminal (xterm) and the
// Markdown renderer are used in every session, so a lazy boundary would only
// turn one request into two and add a loading state. The main bundle is
// therefore deliberately not split.
//
// The board pane is the exception: React Flow, ELK and the layout serve only a
// pane the user opens now and then, and ELK alone is larger than the rest of
// the app, so the pane is loaded lazily (`src/features/board/BoardRegion.tsx`),
// and ELK runs in a Web Worker (`src/features/board/elkWorker.ts`), a chunk of
// its own that only a pane laying a board out loads.
//
// The budget still guards against regressions: the main chunk is ~1205 kB
// today, grown by Delta's own features rather than by a library, so a
// dependency bump or a feature will not cross 1250 kB, pulling in one more
// heavy library will. The worker's chunk (`elkWorker`, ~1460 kB: ELK compiled from
// Java and shipped minified) has its own budget with the same headroom. A
// worker is bundled by a build of its own, so `bundleBudget` is given to that
// build too. The constants feed both Vite's warning limit and `bundleBudget`,
// which fails the build above them, so the two cannot drift apart.
const BUNDLE_BUDGET_KB = 1250;
const CHUNK_BUDGETS_KB = { elkWorker: 1550 };

const workerLicenses = workerPackages(NPM_LICENSES_FILE);

export default defineConfig({
  // What the page was built as, for the failures it reports: a page left open
  // across an upgrade is not the build its server is.
  define: { __DELTA_PAGE_BUILD__: JSON.stringify(pageBuild()) },
  plugins: [
    react(),
    tailwindcss(),
    workspaceSourceMaps(),
    bundleBudget(BUNDLE_BUDGET_KB, CHUNK_BUDGETS_KB),
    workerLicenses.main,
  ],
  worker: {
    plugins: () => [
      workspaceSourceMaps(),
      bundleBudget(BUNDLE_BUDGET_KB, CHUNK_BUDGETS_KB),
      workerLicenses.worker,
    ],
  },
  build: {
    // Set by `make web-dist`, which moves the maps out of `dist/` afterwards for
    // `make resolve-stack` to use (`source-maps/`). Any other build makes none,
    // because `embed-web` compiles in whatever is in `dist/`. `hidden`: the files
    // carry no reference to a map. The files and their names are the same with
    // and without maps.
    sourcemap: process.env.DELTA_WEB_SOURCE_MAPS === '1' ? 'hidden' : false,
    // The bundled npm packages with their licences, which `licenses/collect.ts`
    // (run by `make web-dist`) turns into the list Settings → About shows.
    license: { fileName: NPM_LICENSES_FILE },
    // The largest budget: `bundleBudget` holds each chunk to its own.
    chunkSizeWarningLimit: Math.max(
      BUNDLE_BUDGET_KB,
      ...Object.values(CHUNK_BUDGETS_KB),
    ),
  },
  server: {
    headers: {
      'Content-Security-Policy': contentSecurityPolicy,
    },
    // During real-backend dev, proxy the API and live channels to the local
    // Delta server (its default port; override with DELTA_PORT). Ignored in
    // mock mode (VITE_API_MOCK=1).
    proxy: {
      '/api': `http://127.0.0.1:${backendPort}`,
      '/ws': { target: `ws://127.0.0.1:${backendPort}`, ws: true },
      '/pty': { target: `ws://127.0.0.1:${backendPort}`, ws: true },
      '/comms': { target: `ws://127.0.0.1:${backendPort}`, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // The Playwright end-to-end specs under `e2e/`, `e2e-fake/`, and
    // `e2e-real/` use Playwright's own runner (`pnpm e2e` / `pnpm e2e:fake` /
    // `pnpm e2e:real`); keep them out of the vitest unit-test run.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'e2e/**',
      'e2e-fake/**',
      'e2e-real/**',
    ],
  },
});
