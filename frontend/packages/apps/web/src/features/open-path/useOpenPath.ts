import { useCallback, useRef } from 'react';
import { ApiError, useOpenablePathQuery } from '@delta/api-client';
import type { OpenPathRequest } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { useNotificationStore } from '../../store/notificationStore';

const TITLE = 'Could not open the path';

function reason(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'open_path_not_openable':
        return 'It is no longer there, or can no longer be opened.';
      case 'open_cwd_command_not_found':
        return 'The command that opens files (xdg-open) is not installed.';
      case 'open_cwd_spawn_failed':
        return 'No application could open it.';
    }
  }
  return err instanceof Error ? err.message : 'The request failed.';
}

/**
 * Opens `target` with the operating system's default application, or is `null`
 * while that is not known to be possible. A `null` target never is.
 *
 * Success is silent, as the application opening is the feedback; a failure is
 * shown in the snackbar, also when the caller is gone by then.
 */
export function useOpenPath(target: OpenPathRequest | null): (() => void) | null {
  const client = useApiClient();
  const { data } = useOpenablePathQuery(client, target);
  const showError = useNotificationStore((state) => state.showError);
  const opening = useRef<OpenPathRequest | null>(null);

  const open = useCallback(() => {
    // The server answers only once the opener has had time to give up: a
    // second click until then would open a second window. Another target is
    // free to open meanwhile.
    if (target === null || opening.current === target) {
      return;
    }
    opening.current = target;
    client
      .openPath(target)
      .catch((err: unknown) => showError(TITLE, reason(err)))
      .finally(() => {
        if (opening.current === target) {
          opening.current = null;
        }
      });
  }, [client, target, showError]);

  return data?.openable === true ? open : null;
}
