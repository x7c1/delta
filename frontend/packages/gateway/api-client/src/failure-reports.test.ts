import { expect, it, vi } from 'vitest';
import type { FailureReportRequest } from '@delta/wire-gen';
import { ApiClient } from './http';

it('posts a failure report with the token', async () => {
  const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  const client = new ApiClient({ baseUrl: 'http://localhost', fetchFn, token: 't' });
  const report: FailureReportRequest = {
    level: 'error',
    operation: 'region.board',
    message: 'Error: kaboom',
    stack: null,
    component_stack: null,
    cause: null,
    details: {},
    page_build: 'v1.0.0',
    count: 1,
  };

  await client.reportFailure(report);

  const [url, init] = fetchFn.mock.calls[0];
  expect(url).toBe('http://localhost/api/failure-reports');
  expect(init.method).toBe('POST');
  expect(init.headers.get('Authorization')).toBe('Bearer t');
  expect(JSON.parse(init.body)).toEqual(report);
});
