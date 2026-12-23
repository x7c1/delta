/** The About category: Delta's own licence and the third-party ones. */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { createHandlers } from '@delta/api-mocks';
import {
  renderSettings,
  resetSettingsState,
  server,
  unstubGlobals,
} from '../SettingsView.testkit';
import type { LicenseList } from './licenseList';

const LIST: LicenseList = {
  complete: true,
  delta: { license: 'GPL-3.0-only', text: 0 },
  packages: [
    {
      ecosystem: 'npm',
      name: 'elkjs',
      version: '0.12.2',
      license: 'EPL-2.0 OR GPL-3.0-or-later',
      chosenLicense: 'GPL-3.0-or-later',
      url: 'https://github.com/kieler/elkjs',
      texts: [0, 1],
    },
    {
      ecosystem: 'cargo',
      name: 'option-ext',
      version: '0.2.0',
      license: 'MPL-2.0',
      url: 'https://github.com/soc/option-ext',
      texts: [2],
    },
  ],
  texts: ['GPL TEXT', 'EPL TEXT', 'MPL TEXT'],
};

const LIST_URL = '*/third-party-licenses.json';

/** Answers the list's URL and counts the requests for it. */
function serveList(answer: () => Response | Promise<Response>) {
  const requests = { count: 0 };
  server.use(
    http.get(LIST_URL, () => {
      requests.count += 1;
      return answer();
    }),
  );
  return requests;
}

function openAbout() {
  fireEvent.click(screen.getByTestId('settings-category-about'));
}

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  server.resetHandlers(...createHandlers());
  resetSettingsState();
});
afterEach(unstubGlobals);
afterAll(() => server.close());

describe('AboutSection', () => {
  it('lists the packages with their version and licence', async () => {
    serveList(() => HttpResponse.json(LIST));
    renderSettings();
    openAbout();

    const rows = within(await screen.findByTestId('licenses-list')).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('elkjs0.12.2EPL-2.0 OR GPL-3.0-or-later');
    expect(rows[1]).toHaveTextContent('option-ext0.2.0MPL-2.0');
    expect(screen.queryByText('MPL TEXT')).toBeNull();
    expect(screen.queryByTestId('licenses-incomplete')).toBeNull();
  });

  it('opens a package’s licence text and source link', async () => {
    serveList(() => HttpResponse.json(LIST));
    renderSettings();
    openAbout();

    fireEvent.click(await screen.findByRole('button', { name: /option-ext/ }));
    expect(screen.getByText('MPL TEXT')).toBeInTheDocument();
    expect(screen.getByText('Licence: MPL-2.0')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'https://github.com/soc/option-ext' }),
    ).toHaveAttribute('href', 'https://github.com/soc/option-ext');
  });

  it('says which of the offered licences Delta uses a package under', async () => {
    serveList(() => HttpResponse.json(LIST));
    renderSettings();
    openAbout();

    fireEvent.click(await screen.findByRole('button', { name: /elkjs/ }));
    expect(
      screen.getByText(/Delta uses it under GPL-3\.0-or-later\./),
    ).toBeInTheDocument();
    expect(screen.getByText('EPL TEXT')).toBeInTheDocument();
    expect(screen.getByText('GPL TEXT')).toBeInTheDocument();
  });

  it('shows Delta’s version, licence text and the source of that version', async () => {
    server.use(
      http.get('*/api/version', () =>
        HttpResponse.json({ version: 'v1.2.3+dev.a1b2c3d' }),
      ),
    );
    serveList(() => HttpResponse.json(LIST));
    renderSettings();
    openAbout();

    expect(await screen.findByText('v1.2.3+dev.a1b2c3d')).toBeInTheDocument();
    const source = 'https://github.com/x7c1/delta/tree/v1.2.3';
    expect(screen.getByRole('link', { name: source })).toHaveAttribute(
      'href',
      source,
    );
    expect(screen.getByRole('link', { name: 'GPL-3.0-only' })).toHaveAttribute(
      'href',
      'https://github.com/x7c1/delta/blob/v1.2.3/LICENSE',
    );

    fireEvent.click(
      await screen.findByRole('button', { name: /GNU General Public License/ }),
    );
    expect(screen.getByText('GPL TEXT')).toBeInTheDocument();
  });

  it('requests the list only once About is shown', async () => {
    const requests = serveList(() => HttpResponse.json(LIST));
    renderSettings();
    await screen.findByTestId('launch-options-list');
    expect(requests.count).toBe(0);

    openAbout();
    await screen.findByTestId('licenses-list');
    expect(requests.count).toBe(1);
  });

  it('shows a spinner while the list loads', async () => {
    let answer: (response: Response) => void = () => {};
    serveList(() => new Promise<Response>((resolve) => (answer = resolve)));
    renderSettings();
    openAbout();

    expect(screen.getByText('loading licences')).toBeInTheDocument();
    await waitFor(() => {
      answer(HttpResponse.json(LIST));
      expect(screen.getByTestId('licenses-list')).toBeInTheDocument();
    });
    expect(screen.queryByText('loading licences')).toBeNull();
  });

  it.each([
    ['an error', () => new HttpResponse(null, { status: 500 })],
    ['something other than a list', () => HttpResponse.json({ hello: 1 })],
  ])('offers a retry when the server answers %s', async (_name, failure) => {
    serveList(failure);
    renderSettings();
    openAbout();
    expect(
      await screen.findByText('Could not load the licences.'),
    ).toBeInTheDocument();

    serveList(() => HttpResponse.json(LIST));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('licenses-list')).toBeInTheDocument();
  });

  it('says that an incomplete list leaves out the Rust packages', async () => {
    serveList(() => HttpResponse.json({ ...LIST, complete: false }));
    renderSettings();
    openAbout();
    expect(await screen.findByTestId('licenses-incomplete')).toHaveTextContent(
      'leaves out the Rust packages',
    );
    expect(screen.queryByText(/Delta is built with these/)).toBeNull();
    expect(screen.getByTestId('licenses-list')).toBeInTheDocument();
  });

  it.each([
    ['the SPA’s page', () => HttpResponse.html('<!doctype html><html></html>')],
    ['a 404', () => new HttpResponse(null, { status: 404 })],
  ])('says that the build has no list when answered %s', async (_name, miss) => {
    serveList(miss);
    renderSettings();
    openAbout();
    expect(await screen.findByTestId('licenses-none')).toBeInTheDocument();
    expect(screen.queryByText('Could not load the licences.')).toBeNull();
    expect(screen.getByText('GPL-3.0-only')).toBeInTheDocument();
  });
});
