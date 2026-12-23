import type { ReactNode } from 'react';
import { useVersionQuery } from '@delta/api-client';
import { Button, Collapsible, Spinner } from '@delta/ui-kit';
import { useApiClient } from '../../../data/apiContext';
import type { LicensedPackage, LicenseList } from './licenseList';
import { useLicenseList } from './useLicenseList';

const REPOSITORY_URL = 'https://github.com/x7c1/delta';

/**
 * The content of Settings' About: this Delta's version, licence and source, and the
 * third-party packages it ships with their licences. The packages come from
 * the list the web build writes (`licenses/collect.ts`), fetched only while
 * About is shown (`active`).
 */
export function AboutSection({ active }: { active: boolean }) {
  const versionQuery = useVersionQuery(useApiClient());
  const listQuery = useLicenseList(active);
  const version = versionQuery.data?.version;
  const list = listQuery.data ?? null;

  return (
    <section className="space-y-4" data-testid="about-section">
      <div className="space-y-2">
        <h3 className="text-secondary font-semibold text-fg">About Delta</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption">
          <dt className="text-fg-muted">Version</dt>
          <dd className="font-mono text-code text-fg" data-testid="about-version">
            {version ?? (versionQuery.isError ? 'unknown' : '…')}
          </dd>
          <dt className="text-fg-muted">Licence</dt>
          <dd className="text-fg">
            <ExternalLink href={sourceUrl(version, 'LICENSE')}>
              GPL-3.0-only
            </ExternalLink>
          </dd>
          <dt className="text-fg-muted">Source</dt>
          <dd className="min-w-0 break-all">
            <ExternalLink href={sourceUrl(version)}>
              {sourceUrl(version)}
            </ExternalLink>
          </dd>
        </dl>
        {list !== null && (
          <Collapsible summary="GNU General Public License, version 3">
            <LicenseText text={list.texts[list.delta.text]} />
          </Collapsible>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-secondary font-semibold text-fg">
          Third-party licences
        </h3>
        {listQuery.isPending ? (
          <div className="flex justify-center py-4">
            <Spinner label="loading licences" />
          </div>
        ) : listQuery.isError ? (
          <div className="flex flex-col items-center gap-2 py-4 text-secondary text-fg-muted">
            <p>Could not load the licences.</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => listQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : list === null ? (
          <p className="text-caption text-fg-muted" data-testid="licenses-none">
            This build has no licence list. Installed builds of Delta carry one.
          </p>
        ) : (
          <PackageList list={list} />
        )}
      </div>
    </section>
  );
}

function PackageList({ list }: { list: LicenseList }) {
  return (
    <>
      {list.complete ? (
        <p className="text-caption text-fg-muted">
          Delta is built with these {list.packages.length} packages.
        </p>
      ) : (
        <p
          className="text-caption text-fg-muted"
          role="note"
          data-testid="licenses-incomplete"
        >
          This list is incomplete: it holds {list.packages.length} packages, and
          this build leaves out the Rust packages, or some of them.
        </p>
      )}
      <ul className="flex flex-col gap-1" data-testid="licenses-list">
        {list.packages.map((entry) => (
          <li key={`${entry.ecosystem} ${entry.name}@${entry.version}`}>
            <Collapsible summary={<PackageSummary entry={entry} />}>
              <PackageDetails entry={entry} texts={list.texts} />
            </Collapsible>
          </li>
        ))}
      </ul>
    </>
  );
}

function PackageSummary({ entry }: { entry: LicensedPackage }) {
  return (
    <span className="flex items-baseline gap-2">
      <span className="shrink-0 text-fg">{entry.name}</span>
      <span className="shrink-0 font-mono text-code">{entry.version}</span>
      <span
        className="ml-auto min-w-0 truncate"
        title={entry.license}
      >
        {entry.license}
      </span>
    </span>
  );
}

function PackageDetails({
  entry,
  texts,
}: {
  entry: LicensedPackage;
  texts: string[];
}) {
  return (
    <div className="space-y-2">
      <p className="break-all">
        Source: <ExternalLink href={entry.url}>{entry.url}</ExternalLink>
      </p>
      {entry.chosenLicense === undefined ? (
        // In full: the row truncates a long expression.
        <p className="break-words">Licence: {entry.license}</p>
      ) : (
        <p>
          Offered under {entry.license}. Delta uses it under{' '}
          {entry.chosenLicense}.
        </p>
      )}
      <div className="space-y-2 divide-y divide-border-default">
        {entry.texts.map((index) => (
          <div key={index} className="pb-2 last:pb-0">
            <LicenseText text={texts[index]} />
          </div>
        ))}
      </div>
    </div>
  );
}

function LicenseText({ text }: { text: string }) {
  return (
    <pre className="whitespace-pre-wrap break-words font-mono text-code text-fg">
      {text}
    </pre>
  );
}

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      className="text-accent hover:underline"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

/**
 * Where the source of `version` is on GitHub: the repository at that release's
 * tag, or one file of it. A local build's version carries `+dev.<sha>` after
 * the release it was built on top of, which the tag does not. Before the
 * version is known, the repository's default branch.
 */
function sourceUrl(version: string | undefined, file?: string): string {
  const ref = version?.replace(/\+.*$/, '') ?? 'main';
  return file === undefined
    ? `${REPOSITORY_URL}/tree/${ref}`
    : `${REPOSITORY_URL}/blob/${ref}/${file}`;
}
