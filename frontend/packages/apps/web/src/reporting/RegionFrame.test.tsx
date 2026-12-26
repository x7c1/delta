import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { lazy, type ReactNode } from 'react';
import { consoleSink } from './consoleSink';
import { RegionFrame } from './RegionFrame';

vi.mock('./consoleSink', () => ({ consoleSink: vi.fn() }));

const crash = new Error('kaboom');

function Boom(): never {
  throw crash;
}

function framed(children: ReactNode, resetKey?: string) {
  return (
    <RegionFrame
      name="region.terminal"
      loading={<p>loading</p>}
      crashed={<p>crashed</p>}
      resetKey={resetKey}
    >
      {children}
    </RegionFrame>
  );
}

describe('RegionFrame', () => {
  beforeEach(() => {
    vi.mocked(consoleSink).mockClear();
    // React logs caught errors itself.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('reports a crash once, under its name with the component stack, and shows its fallback', () => {
    render(framed(<Boom />));

    expect(screen.getByText('crashed')).toBeInTheDocument();
    expect(consoleSink).toHaveBeenCalledExactlyOnceWith({
      level: 'error',
      operation: 'region.terminal',
      error: crash,
      details: { componentStack: expect.stringContaining('Boom') },
    });
  });

  it('renders the region again when the reset key changes', () => {
    const { rerender } = render(framed(<Boom />, 'a'));
    rerender(framed(<p>recovered</p>, 'a'));
    expect(screen.getByText('crashed')).toBeInTheDocument();

    rerender(framed(<p>recovered</p>, 'b'));
    expect(screen.getByText('recovered')).toBeInTheDocument();
    expect(screen.queryByText('crashed')).not.toBeInTheDocument();
  });

  it('shows the loading fallback while the region is suspended', async () => {
    let load: (module: { default: () => ReactNode }) => void = () => {};
    const Lazy = lazy(
      () => new Promise<{ default: () => ReactNode }>((resolve) => (load = resolve)),
    );
    render(framed(<Lazy />));
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => load({ default: () => <p>loaded</p> }));
    expect(screen.getByText('loaded')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });
});
