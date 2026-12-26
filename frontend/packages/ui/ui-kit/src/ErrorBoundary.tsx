import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /**
   * Rendered in place of the subtree once it throws, given the caught error
   * and a function that renders the subtree anew.
   */
  fallback: (error: Error, retry: () => void) => ReactNode;
  /**
   * When this value changes, the boundary clears the caught error and re-renders
   * the subtree. Pass something identifying the target (e.g. the focused session
   * id) so moving to a different target retries instead of staying on the
   * fallback forever.
   */
  resetKey?: unknown;
  /**
   * Told of each crash, with React's component stack. Required: the boundary
   * stops the error from going further, so nothing else would report it. Several
   * effects can throw before the fallback replaces the subtree; that is one
   * crash, told with the first error.
   */
  onError: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  /** What was caught, in a wrapper since anything can be thrown, `null` too. */
  caught: { error: Error } | null;
}

/**
 * Catches render and lifecycle errors thrown by its subtree and shows a fallback
 * instead of letting the exception unmount the whole React tree. Use it to fence
 * off a non-essential region — e.g. the embedded terminal, whose attach runs in
 * an effect that can throw — so that region's failure cannot blank the rest of
 * the app. It does not catch errors from event handlers or async callbacks,
 * which React does not route through error boundaries.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { caught: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { caught: { error } };
  }

  componentDidUpdate(prev: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    // Only a crash from before the change: the new target may be what crashed,
    // in the very update that brought it, and would only crash again.
    if (
      this.state.caught !== null &&
      prevState.caught !== null &&
      prev.resetKey !== this.props.resetKey
    ) {
      this.retry();
    }
  }

  /** Whether `onError` was told of the crash the subtree is in. */
  private told = false;

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (this.told) {
      return;
    }
    this.told = true;
    this.props.onError(error, info);
  }

  private readonly retry = (): void => {
    this.told = false;
    this.setState({ caught: null });
  };

  render(): ReactNode {
    const { caught } = this.state;
    return caught !== null
      ? this.props.fallback(caught.error, this.retry)
      : this.props.children;
  }
}
