import type { ReactElement } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiClient } from '@delta/api-client';
import type { StorageDeltaClone } from '@delta/wire-gen';
import { ApiProvider } from '../../../data/apiContext';
import { ErasedGate } from './ErasedGate';

/**
 * Render a Storage block against the MSW mock backend at `http://localhost`,
 * with a fresh query cache and no retries, so a refused request shows at once,
 * inside the gate a successful erase replaces with its report.
 */
export function renderWithApi(ui: ReactElement): RenderResult {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ErasedGate>{ui}</ErasedGate>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

/**
 * One of Delta's clones as `GET /api/storage/delta-clones` lists it, at
 * `path`: removable, holding no ignored file, removed by the erase — unless
 * `overrides` says otherwise. Its repository is the path's last two segments.
 */
export function deltaClone(
  path: string,
  overrides: Partial<StorageDeltaClone> = {},
): StorageDeltaClone {
  return {
    path,
    repository: path.split('/').filter(Boolean).slice(-2).join('/'),
    removal_blocked_reason: null,
    removal_blocked_detail: null,
    sessions: [],
    has_ignored_files: false,
    erase_kept_reason: null,
    erase_detail: null,
    ...overrides,
  };
}
