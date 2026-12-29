import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useComposerStore } from '../../store/composerStore';
import {
  LARGE_REPOSITORY_KB,
  LargeRepositoryNotice,
  roundedRepositorySize,
} from './LargeRepositoryNotice';
import { RepositoryChip } from './RepositoryChip';

describe('LargeRepositoryNotice', () => {
  it('renders nothing below 500 MB', () => {
    const { container } = render(
      <LargeRepositoryNotice diskUsageKb={LARGE_REPOSITORY_KB - 1} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('says the first setup takes a while from 500 MB, with the size rounded', () => {
    render(<LargeRepositoryNotice diskUsageKb={1_887_437} />);
    expect(screen.getByTestId('large-repository-notice')).toHaveTextContent(
      'This repository is large (about 1.8 GB), so the first setup takes a while.',
    );
  });

  it('rounds to whole MB below a GB and to a tenth of a GB from it', () => {
    expect(roundedRepositorySize(LARGE_REPOSITORY_KB)).toBe('500 MB');
    expect(roundedRepositorySize(700 * 1024 + 300)).toBe('700 MB');
    expect(roundedRepositorySize(1024 * 1024)).toBe('1.0 GB');
  });
});

describe('RepositoryChip', () => {
  afterEach(() => {
    // Unmounted first, so the reset updates no rendered chip.
    cleanup();
    useComposerStore.setState({ newSessionRepository: null });
  });

  function pick(diskUsageKb: number, hasLocalClone: boolean) {
    useComposerStore.setState({
      newSessionRepository: { owner: 'x7c1', name: 'big', diskUsageKb, hasLocalClone },
    });
    render(<RepositoryChip />);
  }

  it('shows the picked repository and the notice when a clone of a large one is needed', () => {
    pick(1_887_437, false);
    expect(screen.getByTestId('repository-chip')).toHaveTextContent('x7c1/big');
    expect(screen.getByTestId('large-repository-notice')).toBeInTheDocument();
  });

  it('shows no notice when Delta already has a clone', () => {
    pick(1_887_437, true);
    expect(screen.getByTestId('repository-chip')).toBeInTheDocument();
    expect(screen.queryByTestId('large-repository-notice')).toBeNull();
  });

  it('shows no notice for a repository under 500 MB', () => {
    pick(LARGE_REPOSITORY_KB - 1, false);
    expect(screen.queryByTestId('large-repository-notice')).toBeNull();
  });

  it('renders nothing when no repository is picked', () => {
    const { container } = render(<RepositoryChip />);
    expect(container).toBeEmptyDOMElement();
  });
});
