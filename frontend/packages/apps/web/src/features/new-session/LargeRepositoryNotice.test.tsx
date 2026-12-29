import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  LARGE_REPOSITORY_KB,
  LargeRepositoryNotice,
} from './LargeRepositoryNotice';

describe('LargeRepositoryNotice', () => {
  it('renders nothing below 500 MB', () => {
    const { container } = render(
      <LargeRepositoryNotice diskUsageKb={LARGE_REPOSITORY_KB - 1} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('says the first setup takes a while from 500 MB, in megabytes below a gigabyte', () => {
    render(<LargeRepositoryNotice diskUsageKb={LARGE_REPOSITORY_KB} />);
    expect(screen.getByTestId('large-repository-notice')).toHaveTextContent(
      'This repository is large (about 500 MB), so the first setup takes a while.',
    );
  });

  it('gives a size that rounds to 1024 MB as a gigabyte', () => {
    render(<LargeRepositoryNotice diskUsageKb={1024 * 1024 - 100} />);
    expect(screen.getByTestId('large-repository-notice')).toHaveTextContent(
      'This repository is large (about 1.0 GB), so the first setup takes a while.',
    );
  });

  it('gives a size of a gigabyte or more in gigabytes, to one decimal', () => {
    render(<LargeRepositoryNotice diskUsageKb={1_887_436} />);
    expect(screen.getByTestId('large-repository-notice')).toHaveTextContent(
      'This repository is large (about 1.8 GB), so the first setup takes a while.',
    );
  });
});
