import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { isLicenseList, LICENSE_LIST_FILE, type LicenseList } from './licenseList';

/**
 * The licence list of this build, or null when the build has none. Asked for
 * once per page and only while `active`: the file is part of the running
 * server, so it cannot change under the page.
 */
export function useLicenseList(
  active: boolean,
): UseQueryResult<LicenseList | null> {
  return useQuery({
    queryKey: ['license-list'],
    queryFn: fetchLicenseList,
    enabled: active,
    staleTime: Infinity,
    retry: false,
  });
}

async function fetchLicenseList(): Promise<LicenseList | null> {
  // The page's own origin, not the API's: the list is one of the page's files.
  const response = await fetch(
    new URL(`/${LICENSE_LIST_FILE}`, window.location.origin),
    { headers: { Accept: 'application/json' } },
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`The licence list answered ${response.status}.`);
  }
  // A server that falls back to the page for an unknown path (Vite's, under
  // `make dev` and in mock mode) answers 200 with HTML when there is no list.
  if (response.headers.get('Content-Type')?.includes('text/html')) {
    return null;
  }
  const list: unknown = await response.json();
  if (!isLicenseList(list)) {
    throw new Error('The licence list has an unexpected form.');
  }
  return list;
}
