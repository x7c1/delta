import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './App';
import { MACOS_SHELL } from './shell';

// The workspace itself is irrelevant here; only the root around it is.
const workspace = vi.hoisted(() => ({ crash: null as Error | null }));
vi.mock('./features/workspace/WorkspaceScreen', () => ({
  WorkspaceScreen: () => {
    if (workspace.crash !== null) {
      throw workspace.crash;
    }
    return <div data-testid="workspace" />;
  },
}));

describe('App title-bar inset', () => {
  afterEach(() => {
    delete document.documentElement.dataset.shell;
  });

  it('reserves the title-bar strip above the workspace in the macOS shell', () => {
    document.documentElement.dataset.shell = MACOS_SHELL;
    render(<App auth={{ kind: 'ready' }} />);

    const strip = screen.getByTestId('shell-title-bar');
    expect(strip).toHaveClass('h-(--shell-top-inset)');
    expect(strip).toHaveAttribute('aria-hidden', 'true');
    // The strip comes first in the root column, so the workspace is laid out
    // below it rather than under the native title bar.
    expect(
      strip.compareDocumentPosition(screen.getByTestId('workspace')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('reserves nothing outside the macOS shell', () => {
    render(<App auth={{ kind: 'ready' }} />);

    expect(screen.getByTestId('workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('shell-title-bar')).not.toBeInTheDocument();
  });
});

describe('App crash', () => {
  afterEach(() => {
    workspace.crash = null;
    vi.restoreAllMocks();
  });

  it('shows a notice offering a reload', () => {
    // React and the reporter both write the crash to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    workspace.crash = new Error('kaboom');
    render(<App auth={{ kind: 'ready' }} />);

    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});
