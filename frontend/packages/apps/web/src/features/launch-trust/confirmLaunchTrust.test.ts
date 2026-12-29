import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '@delta/api-client';
import type { LaunchTrustResponse } from '@delta/wire-gen';
import type { NewSessionLaunch } from '../../store/liveStore';
import { confirmLaunchTrust } from './confirmLaunchTrust';
import { useLaunchTrustStore } from './launchTrustStore';

const WORKTREE_LAUNCH: NewSessionLaunch = {
  workdir: '/home/dev/app',
  launchOptionIds: [],
  provider: 'claude',
  worktree: { start_point: { kind: 'remote_branch', name: 'feature' } },
  pullRequestNumber: null,
};

const ASKS: LaunchTrustResponse = {
  needs_confirmation: true,
  repository_untrusted: true,
  commit: 'abc123',
  agent_config_changes: [],
};

function clientAnswering(answer: () => Promise<LaunchTrustResponse>) {
  const client = new ApiClient({ baseUrl: 'http://localhost' });
  const check = vi.spyOn(client, 'checkLaunchTrust').mockImplementation(answer);
  return { client, check };
}

describe('confirmLaunchTrust', () => {
  beforeEach(() => useLaunchTrustStore.setState({ pending: null }));
  afterEach(() => vi.restoreAllMocks());

  it('asks the server nothing for a launch without a worktree', async () => {
    const { client, check } = clientAnswering(() => Promise.resolve(ASKS));

    await expect(
      confirmLaunchTrust(client, { ...WORKTREE_LAUNCH, worktree: null }),
    ).resolves.toEqual({
      proceed: true,
      confirmedCommit: null,
      repositoryTrustConfirmed: false,
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('resolves with the shown commit once the user accepts', async () => {
    const { client } = clientAnswering(() => Promise.resolve(ASKS));

    const decision = confirmLaunchTrust(client, WORKTREE_LAUNCH);
    await vi.waitFor(() =>
      expect(useLaunchTrustStore.getState().pending?.check).toEqual(ASKS),
    );
    useLaunchTrustStore.getState().answer(true);

    await expect(decision).resolves.toEqual({
      proceed: true,
      confirmedCommit: 'abc123',
      repositoryTrustConfirmed: false,
    });
    expect(useLaunchTrustStore.getState().pending).toBeNull();
  });

  it('resolves to send nothing when the user cancels', async () => {
    const { client } = clientAnswering(() => Promise.resolve(ASKS));

    const decision = confirmLaunchTrust(client, WORKTREE_LAUNCH);
    await vi.waitFor(() =>
      expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
    );
    useLaunchTrustStore.getState().answer(false);

    await expect(decision).resolves.toEqual({ proceed: false });
  });

  it('goes ahead unconfirmed and reports it when the check itself fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new Error('network down');
    const { client } = clientAnswering(() => Promise.reject(failure));

    await expect(confirmLaunchTrust(client, WORKTREE_LAUNCH)).resolves.toEqual({
      proceed: true,
      confirmedCommit: null,
      repositoryTrustConfirmed: false,
    });
    expect(useLaunchTrustStore.getState().pending).toBeNull();
    expect(warn).toHaveBeenCalledExactlyOnceWith('[launch-trust.check]', failure);
  });

  describe('for a launch in a repository', () => {
    const REPOSITORY_LAUNCH: NewSessionLaunch = {
      repository: { owner: 'x7c1', name: 'other' },
      launchOptionIds: [],
      provider: 'claude',
      worktree: {
        start_point: { kind: 'use_remote_branch', name: 'fix/obscure' },
      },
      pullRequestNumber: 9,
    };
    const ASKS_ABOUT_REPOSITORY: LaunchTrustResponse = {
      needs_confirmation: true,
      repository_untrusted: true,
      commit: null,
      agent_config_changes: [],
    };

    it('asks about the repository on its start point, and confirms its trust once the user accepts', async () => {
      const { client, check } = clientAnswering(() =>
        Promise.resolve(ASKS_ABOUT_REPOSITORY),
      );

      const decision = confirmLaunchTrust(client, REPOSITORY_LAUNCH);
      await vi.waitFor(() =>
        expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
      );
      useLaunchTrustStore.getState().answer(true);

      await expect(decision).resolves.toEqual({
        proceed: true,
        confirmedCommit: null,
        repositoryTrustConfirmed: true,
      });
      expect(check).toHaveBeenCalledExactlyOnceWith({
        repository: { owner: 'x7c1', name: 'other' },
        start_point: { kind: 'use_remote_branch', name: 'fix/obscure' },
        provider: 'claude',
      });
    });

    it('asks about the default branch when the launch names no worktree', async () => {
      const { client, check } = clientAnswering(() =>
        Promise.resolve({ ...ASKS_ABOUT_REPOSITORY, needs_confirmation: false }),
      );

      await expect(
        confirmLaunchTrust(client, { ...REPOSITORY_LAUNCH, worktree: null }),
      ).resolves.toEqual({
        proceed: true,
        confirmedCommit: null,
        repositoryTrustConfirmed: false,
      });
      expect(check).toHaveBeenCalledExactlyOnceWith({
        repository: { owner: 'x7c1', name: 'other' },
        start_point: { kind: 'head' },
        provider: 'claude',
      });
    });

    it('resolves to send nothing when the user cancels', async () => {
      const { client } = clientAnswering(() =>
        Promise.resolve(ASKS_ABOUT_REPOSITORY),
      );

      const decision = confirmLaunchTrust(client, REPOSITORY_LAUNCH);
      await vi.waitFor(() =>
        expect(useLaunchTrustStore.getState().pending).not.toBeNull(),
      );
      useLaunchTrustStore.getState().answer(false);

      await expect(decision).resolves.toEqual({ proceed: false });
    });
  });
});
