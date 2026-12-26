import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from './http';

describe('ApiTransport and the HTTP cache', () => {
  it.each<{
    name: string;
    call: (client: ApiClient) => Promise<unknown>;
    answer: Response;
    ifNoneMatch: string | null;
  }>([
    {
      name: 'a request',
      call: (client) => client.getVersion(),
      answer: new Response('{}'),
      ifNoneMatch: null,
    },
    {
      name: 'a request that revalidates a held board',
      call: (client) => client.getSessionBoard('sess-1', 'a.board.json', 'r1'),
      answer: new Response(null, { status: 304 }),
      ifNoneMatch: '"r1"',
    },
    {
      name: 'the one-time code exchange',
      call: (client) => client.exchangeAuthCode('the-code'),
      answer: new Response('{"token":"tok"}'),
      ifNoneMatch: null,
    },
  ])('sends $name with no-store', async ({ call, answer, ifNoneMatch }) => {
    const fetchFn = vi.fn().mockResolvedValue(answer);

    await call(new ApiClient({ fetchFn, token: 'tok' }));

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(init.cache).toBe('no-store');
    expect(new Headers(init.headers).get('If-None-Match')).toBe(ifNoneMatch);
  });
});
