import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AUTH_TOKEN_STORAGE_KEY } from '../features/auth/tokenStore';

const report = { level: 'error', operation: 'board.edit', error: new Error('refused') } as const;

let fetchFn: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // A sink of its own for each test, with nothing held.
  vi.resetModules();
  fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchFn);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

it('sends through the API client with the token, once the page has it', async () => {
  const { sendHeldReports, serverSink } = await import('./serverSink');
  serverSink(report);
  expect(fetchFn).not.toHaveBeenCalled();

  window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, 'the-token');
  sendHeldReports();

  expect(fetchFn).toHaveBeenCalledOnce();
  const [url, init] = fetchFn.mock.calls[0];
  expect(url).toBe('/api/failure-reports');
  expect(new Headers(init.headers).get('Authorization')).toBe('Bearer the-token');
  expect(JSON.parse(init.body)).toMatchObject({
    message: 'Error: refused',
    page_build: expect.stringMatching(/^v\d/),
  });
});

it('reports nothing about a send that failed', async () => {
  window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, 'the-token');
  fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { reportError } = await import('./report');

  reportError('board.edit', { caught: report.error });
  await new Promise((resolve) => setTimeout(resolve, 5));

  expect(fetchFn).toHaveBeenCalledOnce();
  expect(errors).toHaveBeenCalledOnce();
  errors.mockRestore();
});

it('sends nothing in mock mode', async () => {
  vi.stubEnv('VITE_API_MOCK', '1');
  window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, 'the-token');
  const { sendHeldReports, serverSink } = await import('./serverSink');

  serverSink(report);
  sendHeldReports();

  expect(fetchFn).not.toHaveBeenCalled();
});
