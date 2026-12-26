import { reportError } from './reporting/report';

/**
 * Run `bootstrap`, which brings the app up. When it fails, report that and
 * show it on the page, which would otherwise stay blank.
 */
export async function startApp(bootstrap: () => Promise<void>): Promise<void> {
  try {
    await bootstrap();
  } catch (error) {
    reportError('app.startup', { caught: error });
    showStartupFailure();
  }
}

/**
 * The page of a failed startup. Built with the DOM alone, since React may not
 * have rendered or loaded, and in `<body>` when even the root is missing.
 */
function showStartupFailure(): void {
  const title = document.createElement('p');
  title.textContent = 'Delta could not start.';
  const advice = document.createElement('p');
  advice.className = 'text-caption text-fg-subtle';
  advice.textContent = 'Reload the page to try again.';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className =
    'rounded-md border border-border-default bg-surface px-3 py-1.5 text-caption font-medium text-fg';
  reload.textContent = 'Reload';
  reload.addEventListener('click', () => window.location.reload());

  const page = document.createElement('div');
  page.setAttribute('role', 'alert');
  page.className =
    'flex h-full flex-col items-center justify-center gap-2 bg-surface-elevated text-secondary text-fg-muted';
  page.append(title, advice, reload);
  (document.getElementById('root') ?? document.body).replaceChildren(page);
}
