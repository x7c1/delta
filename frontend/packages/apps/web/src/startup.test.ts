import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { consoleSink } from './reporting/consoleSink';
import { startApp } from './startup';

vi.mock('./reporting/consoleSink', () => ({ consoleSink: vi.fn() }));

beforeEach(() => vi.mocked(consoleSink).mockClear());
afterEach(() => document.body.replaceChildren());

it('reports a failed startup once and offers a reload in the root', async () => {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const error = new Error('no worker');

  await startApp(() => Promise.reject(error));

  expect(consoleSink).toHaveBeenCalledExactlyOnceWith({
    level: 'error',
    operation: 'app.startup',
    error,
  });
  expect(root).toHaveTextContent('Delta could not start.');
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
});

it('leaves a page that started alone', async () => {
  await startApp(() => Promise.resolve());

  expect(consoleSink).not.toHaveBeenCalled();
  expect(document.body).toBeEmptyDOMElement();
});

it('is what the entry module runs: a page without a root says so', async () => {
  await import('./main');

  await waitFor(() =>
    expect(document.body).toHaveTextContent('Delta could not start.'),
  );
  expect(vi.mocked(consoleSink).mock.calls.map(([{ operation }]) => operation)).toEqual([
    'app.startup',
  ]);
});
