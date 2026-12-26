import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { lazy, type ReactNode } from 'react';
import { consoleSink } from './consoleSink';
import { RegionFrame } from './RegionFrame';
import { RegionNotice } from './RegionNotice';

vi.mock('./consoleSink', () => ({ consoleSink: vi.fn() }));

const crash = new Error('kaboom');

function Boom(): never {
  throw crash;
}

const CRASHED = 'The terminal could not be displayed.';

function tryAgain() {
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
}

function framed(children: ReactNode, resetKey?: string) {
  return (
    <RegionFrame
      name="region.terminal"
      loading={<p>loading</p>}
      crashed={(crash) => <RegionNotice part="The terminal" crash={crash} />}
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

    expect(screen.getByText(CRASHED)).toBeInTheDocument();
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
    expect(screen.getByText(CRASHED)).toBeInTheDocument();

    rerender(framed(<p>recovered</p>, 'b'));
    expect(screen.getByText('recovered')).toBeInTheDocument();
    expect(screen.queryByText(CRASHED)).not.toBeInTheDocument();
  });

  it('renders the region anew when its notice asks to', () => {
    const { rerender } = render(framed(<Boom />));
    rerender(framed(<p>recovered</p>));

    tryAgain();

    expect(screen.getByText('recovered')).toBeInTheDocument();
  });

  it('says so when trying again crashes at once, each time', () => {
    const { rerender } = render(framed(<Boom />, 'a'));
    expect(screen.queryByText(/failed again/)).not.toBeInTheDocument();

    tryAgain();
    expect(screen.getByText('It failed again.')).toBeInTheDocument();
    tryAgain();
    expect(screen.getByText('It failed again (2 times).')).toBeInTheDocument();

    // Another content's crash is its first.
    rerender(framed(<Boom />, 'b'));
    expect(screen.getByText(CRASHED)).toBeInTheDocument();
    expect(screen.queryByText(/failed again/)).not.toBeInTheDocument();
  });

  it('does not take a later crash for trying again having failed', () => {
    const { rerender } = render(framed(<Boom />));
    rerender(framed(<p>recovered</p>));
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    tryAgain();

    now.mockReturnValue(61_000);
    rerender(framed(<Boom />));

    expect(screen.getByText(CRASHED)).toBeInTheDocument();
    expect(screen.queryByText(/failed again/)).not.toBeInTheDocument();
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
