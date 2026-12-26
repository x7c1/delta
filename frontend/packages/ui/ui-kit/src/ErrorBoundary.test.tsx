import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { ErrorBoundary } from './ErrorBoundary';

function Boom(): never {
  throw new Error('kaboom');
}

describe('ErrorBoundary', () => {
  const onError = vi.fn();

  beforeEach(() => {
    onError.mockClear();
    // React logs caught errors to the console; silence the expected noise so the
    // test output stays readable without hiding real failures.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the fallback instead of unmounting when a child throws', () => {
    render(
      <ErrorBoundary onError={onError} fallback={(error) => <p>caught: {error.message}</p>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText('caught: kaboom')).toBeInTheDocument();
  });

  it('passes the crash and its component stack to onError', () => {
    render(
      <ErrorBoundary onError={onError} fallback={() => <p>fallback</p>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'kaboom' }),
      { componentStack: expect.stringContaining('Boom') },
    );
  });

  it('renders children normally when nothing throws', () => {
    render(
      <ErrorBoundary onError={onError} fallback={() => <p>fallback</p>}>
        <p>healthy</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('healthy')).toBeInTheDocument();
    expect(screen.queryByText('fallback')).not.toBeInTheDocument();
  });

  it('clears the error and retries the subtree when resetKey changes', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="a" onError={onError} fallback={() => <p>fallback</p>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText('fallback')).toBeInTheDocument();

    rerender(
      <ErrorBoundary resetKey="b" onError={onError} fallback={() => <p>fallback</p>}>
        <p>recovered</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('recovered')).toBeInTheDocument();
    expect(screen.queryByText('fallback')).not.toBeInTheDocument();
  });

  it('does not retry a target that crashed as it was switched to', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="a" onError={onError} fallback={() => <p>fallback</p>}>
        <p>healthy</p>
      </ErrorBoundary>,
    );

    rerender(
      <ErrorBoundary resetKey="b" onError={onError} fallback={() => <p>fallback</p>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText('fallback')).toBeInTheDocument();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('tells of one crash when several effects throw at once, and of the next one', () => {
    function BoomInEffect({ message }: { message: string }) {
      useEffect(() => {
        throw new Error(message);
      });
      return null;
    }
    render(
      <ErrorBoundary
        onError={onError}
        fallback={(_error, retry) => <button onClick={retry}>retry</button>}
      >
        <BoomInEffect message="first" />
        <BoomInEffect message="second" />
      </ErrorBoundary>,
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toMatchObject({ message: 'first' });

    fireEvent.click(screen.getByText('retry'));
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('renders the subtree anew when the fallback asks to retry', () => {
    let broken = true;
    const Flaky = () => {
      if (broken) {
        throw new Error('kaboom');
      }
      return <p>recovered</p>;
    };
    render(
      <ErrorBoundary
        onError={onError}
        fallback={(_error, retry) => <button onClick={retry}>retry</button>}
      >
        <Flaky />
      </ErrorBoundary>,
    );

    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));

    expect(screen.getByText('recovered')).toBeInTheDocument();
  });

  it('shows the fallback when what was thrown is null', () => {
    const ThrowsNull = (): never => {
      throw null;
    };
    render(
      <ErrorBoundary onError={onError} fallback={() => <p>fallback</p>}>
        <ThrowsNull />
      </ErrorBoundary>,
    );

    expect(screen.getByText('fallback')).toBeInTheDocument();
  });
});
