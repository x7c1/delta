import type {
  AuthExchangeRequest,
  AuthExchangeResponse,
} from '@delta/wire-gen';
import { ApiError, readError } from './errors';

/**
 * The single place in the codebase where `fetch` is allowed. All REST calls to
 * the Delta server are confined to this module and return the generated
 * `@delta/wire-gen` types.
 */

export interface ApiClientOptions {
  /** Base URL for the REST surface. Defaults to a same-origin relative base. */
  baseUrl?: string;
  /** Injectable fetch, primarily for tests. Defaults to the global `fetch`. */
  fetchFn?: typeof fetch;
  /**
   * The per-run bearer token the server requires on every API call. When set,
   * it is sent as `Authorization: Bearer <token>` on every request. Omitted
   * (or empty) in mock mode, where no real backend is reached — absence just
   * means "attach nothing".
   */
  token?: string;
  /**
   * Called when the server answers `401`: the token is missing, or belongs to
   * an earlier run of the server (it mints a new one each start). The request
   * still fails with an {@link ApiError}; this only lets the app swap its UI
   * for the screen that asks for a new link. A refused WebSocket upgrade never
   * reaches it directly (see {@link ApiTransport.recheckAuth}).
   */
  onUnauthorized?: () => void;
}

/**
 * The transport every endpoint of `ApiClient` goes through: the base URL,
 * the per-run bearer token and the error handling, plus the auth calls that
 * work on the token itself. The endpoints live in one module per resource, each
 * a class that extends the previous one, and `ApiClient` is the last of them.
 */
export class ApiTransport {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly token: string;
  private readonly onUnauthorized: () => void;
  /** The re-check in flight, shared by every socket that closed meanwhile. */
  private authRecheck: Promise<void> | null = null;

  constructor(options: ApiClientOptions = {}) {
    // Normalise away any trailing slash so we can concatenate paths directly.
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.token = options.token ?? '';
    this.onUnauthorized = options.onUnauthorized ?? (() => {});
  }

  /**
   * Merge the per-run bearer token into a request's headers. This is the single
   * chokepoint every REST call passes through, so setting it here covers the
   * whole surface. When no token is configured (mock mode) the request goes out
   * unchanged — absence means "attach nothing".
   */
  private authorized(init?: RequestInit): RequestInit | undefined {
    if (!this.token) {
      return init;
    }
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    return { ...init, headers };
  }

  /**
   * Every request goes through here, so that none reads the browser's HTTP
   * cache. The server forbids storing as well, but that does not stop the
   * browser reading a response it stored from an older build. See "HTTP
   * caching" in `docs/guides/api/README.md`.
   */
  private fetchUncached(path: string, init?: RequestInit): Promise<Response> {
    return this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      cache: 'no-store',
    });
  }

  protected async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await this.send(path, init);
    return (await response.json()) as T;
  }

  /** Like {@link request} but for endpoints that reply `204 No Content`. */
  protected async requestNoContent(
    path: string,
    init?: RequestInit,
  ): Promise<void> {
    await this.send(path, init);
  }

  /**
   * Send one authorized request, throwing an {@link ApiError} for a non-2xx
   * answer — after telling `onUnauthorized` about a `401`. With
   * `allowNotModified`, a `304` is handed back as is rather than thrown, for a
   * conditional request whose caller still holds the body.
   */
  protected async send(
    path: string,
    init?: RequestInit,
    { allowNotModified = false }: { allowNotModified?: boolean } = {},
  ): Promise<Response> {
    const response = await this.fetchUncached(path, this.authorized(init));
    if (allowNotModified && response.status === 304) {
      return response;
    }
    if (!response.ok) {
      if (response.status === 401) {
        this.onUnauthorized();
      }
      const { message, code, kind } = await readError(response);
      throw new ApiError(response.status, message, code, kind);
    }
    return response;
  }

  /**
   * Ask the server whether it still accepts the token, after a live socket
   * (`/ws`, `/comms`, `/pty`) closed without the app closing it.
   *
   * Those sockets present the token on the upgrade, and a server that refuses
   * it answers the upgrade with `401` — but a browser never tells the page why
   * an upgrade failed, so the socket just closes. One cheap authenticated
   * request (`GET /api/version`) tells a refused token apart: its `401` reaches
   * `onUnauthorized` like any other. Any other outcome — the token is fine, the
   * network is down, the server is restarting — resolves quietly, leaving the
   * socket's own reconnecting to deal with it.
   *
   * Sockets that close together (a server restart drops all of them) share
   * the one request in flight. Never rejects.
   */
  recheckAuth(): Promise<void> {
    this.authRecheck ??= this.send('/api/version')
      .then(
        () => undefined,
        (error: unknown) => {
          // A `401` was already reported by `send`; anything else is for the
          // socket's reconnecting to ride out, not for the gate.
          if (!(error instanceof ApiError && error.status === 401)) {
            console.debug('the auth re-check did not get through', error);
          }
        },
      )
      .finally(() => {
        this.authRecheck = null;
      });
    return this.authRecheck;
  }

  /**
   * `POST /api/auth/exchange` — trade the one-time code the page was opened
   * with for the server's per-run bearer token. Sent without a token (the page
   * has none yet) and without reporting a `401` to `onUnauthorized`: a used,
   * expired or unknown code answers `401`, which the caller handles itself
   * through the thrown {@link ApiError}.
   */
  async exchangeAuthCode(code: string): Promise<string> {
    const body: AuthExchangeRequest = { code };
    const response = await this.fetchUncached('/api/auth/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const { message, code: errorCode, kind } = await readError(response);
      throw new ApiError(response.status, message, errorCode, kind);
    }
    const { token } = (await response.json()) as AuthExchangeResponse;
    return token;
  }
}
