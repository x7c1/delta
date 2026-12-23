/**
 * Writes the licence list the app shows into `dist/`, from the npm list the
 * web build left there, from cargo-about and from the Rust toolchain's notice
 * for the standard library. `make web-dist` runs it after the
 * build; docs/guides/development/README.md ("Third-party licences") describes
 * the whole collection. Node runs this file as is, so it and what it imports
 * hold only types Node can strip.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { LICENSE_LIST_FILE } from '../src/features/settings/about/licenseList.ts';
import { ALLOWED_NPM_LICENSES } from './allowedLicenses.ts';
import {
  type CargoAboutReport,
  type Crate,
  type LicenseFile,
  LicenseProblems,
  mergeLicenses,
  type NpmPackage,
} from './mergeLicenses.ts';
import { NPM_LICENSES_FILE } from './npmLicensesFile.ts';
import {
  findRustStandardLibrary,
  type RustStandardLibrary,
} from './rustStandardLibrary.ts';
import { SUPPLEMENT } from './supplement.ts';
import { readNpmPackage } from './workerPackages.ts';

/** Keep the version the same as in ci.yml, bundle.yml and the guide. */
const CARGO_ABOUT_INSTALL =
  'cargo install cargo-about@0.9.3 --locked --features cli';

/** The binaries the bundles ship: the app, and the `.deb`'s update helper. */
const SHIPPED_CRATES = ['delta-desktop', 'delta-update-helper'];

const GUIDE = '"Third-party licences" in docs/guides/development/README.md';

const webRoot = join(import.meta.dirname, '..');
const frontendRoot = join(webRoot, '../../..');
const repositoryRoot = join(frontendRoot, '..');
const backendRoot = join(repositoryRoot, 'backend');
const dist = join(webRoot, 'dist');

/** Ends the run with a message rather than a stack trace. */
class CollectionFailure extends Error {}

try {
  collect();
} catch (error) {
  if (error instanceof LicenseProblems) {
    console.error('licences: the collected licences cannot be shipped:');
    for (const problem of error.problems) {
      console.error(`  - ${problem}`);
    }
    console.error(`See ${GUIDE}.`);
  } else if (error instanceof CollectionFailure) {
    console.error(`licences: ${error.message}`);
  } else {
    throw error;
  }
  process.exitCode = 1;
}

function collect(): void {
  // A release must carry the complete list.
  const strict = process.env.DELTA_BUILD_ORIGIN === 'release';
  const npm = takeNpmPackages();
  const rust = runCargoAbout();
  if (rust === null) {
    console.error(
      `licences: cargo-about is not installed, so the list ${strict ? 'cannot be complete' : 'leaves out the Rust packages'}. Install it with:\n  ${CARGO_ABOUT_INSTALL}`,
    );
  }
  const rustStandardLibrary = readRustStandardLibrary(strict);
  const repositories = npmRepositories();
  const { list, unusedNotices } = mergeLicenses({
    strict,
    npm,
    rust,
    rustStandardLibrary,
    delta: {
      license: 'GPL-3.0-only',
      text: readFileSync(join(repositoryRoot, 'LICENSE'), 'utf8'),
    },
    allowedNpmLicenses: ALLOWED_NPM_LICENSES,
    supplement: SUPPLEMENT,
    readNotice: (file) =>
      readFileSync(join(import.meta.dirname, 'notices', file), 'utf8'),
    crateLicenseFiles,
    npmRepository: (name, version) => repositories.get(`${name}@${version}`),
  });
  for (const entry of unusedNotices) {
    console.error(`licences: the supplement's notice for ${entry} is unused`);
  }
  writeFileSync(join(dist, LICENSE_LIST_FILE), JSON.stringify(list));
  console.log(
    `licences: ${list.packages.length} packages in dist/${LICENSE_LIST_FILE}${list.complete ? '' : ' (incomplete)'}`,
  );
}

/**
 * The packages in the bundle. The build's list is removed from `dist/`, whose
 * every file is compiled into the server.
 */
function takeNpmPackages(): NpmPackage[] {
  const file = join(dist, NPM_LICENSES_FILE);
  if (!existsSync(file)) {
    throw new CollectionFailure(`${file} is missing: build the web app first`);
  }
  const listed: NpmPackage[] = JSON.parse(readFileSync(file, 'utf8'));
  rmSync(file);
  const unlisted = SUPPLEMENT.unlistedNpmPackages.map((name) => {
    const found = readNpmPackage(join(webRoot, 'node_modules', name));
    if (found === undefined) {
      throw new CollectionFailure(`npm package ${name} is not installed`);
    }
    return found;
  });
  return [...listed, ...unlisted];
}

/** cargo-about's report on each shipped binary; null when not installed. */
function runCargoAbout(): CargoAboutReport[] | null {
  const reports: CargoAboutReport[] = [];
  for (const crate of SHIPPED_CRATES) {
    const { error, status, signal, stdout } = spawnSync(
      'cargo-about',
      [
        'generate',
        '--fail',
        '--locked',
        '--format',
        'json',
        '--config',
        join(backendRoot, 'about.toml'),
        '--manifest-path',
        join(backendRoot, 'crates/apps', crate, 'Cargo.toml'),
      ],
      {
        cwd: backendRoot,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        // Its own messages name the crate a licence was refused for.
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    if (error !== undefined) {
      if ('code' in error && error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
    if (status !== 0) {
      throw new CollectionFailure(
        `cargo-about failed for ${crate} (${signal ?? `exit status ${status}`}); see its output above. If it refused a crate's licence, see ${GUIDE}.`,
      );
    }
    reports.push(JSON.parse(stdout));
  }
  return reports;
}

/**
 * The notice of the toolchain `rust-toolchain.toml` selects; null, with a
 * warning, when it cannot be found.
 */
function readRustStandardLibrary(strict: boolean): RustStandardLibrary | null {
  const lookup = findRustStandardLibrary({
    rustc: (args) => {
      // From the repository, so that rustup applies rust-toolchain.toml.
      const { error, status, stdout } = spawnSync('rustc', args, {
        cwd: repositoryRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      return error === undefined && status === 0 ? stdout : undefined;
    },
    readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined),
    machinePaths: [repositoryRoot, homedir()],
  });
  if ('problem' in lookup) {
    throw new CollectionFailure(lookup.problem);
  }
  if ('missing' in lookup) {
    console.error(
      `licences: the Rust standard library's notice was not found (${lookup.missing}), so the list ${strict ? 'cannot be complete' : 'leaves it out'}. It comes with the rustc component of the toolchain rust-toolchain.toml names.`,
    );
    return null;
  }
  return lookup.found;
}

function crateLicenseFiles(crate: Crate): LicenseFile[] {
  const dir = dirname(crate.manifest_path);
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /^((un)?licen[sc]e|copying|copyright|notice)/i.test(entry.name) &&
        // Metadata about the licence, not its text.
        !entry.name.endsWith('.spdx'),
    )
    .map(({ name }) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
}

/** `name@version` → `repository` of every package in pnpm's store. */
function npmRepositories(): Map<string, string> {
  const repositories = new Map<string, string>();
  const store = join(frontendRoot, 'node_modules/.pnpm');
  // `.pnpm/<id>/node_modules/` holds one package, next to links to its
  // dependencies.
  for (const id of readdirSync(store)) {
    for (const dir of packageDirs(join(store, id, 'node_modules'))) {
      const { name, version, repository } = JSON.parse(
        readFileSync(join(dir, 'package.json'), 'utf8'),
      );
      const url = typeof repository === 'object' ? repository?.url : repository;
      if (typeof url === 'string') {
        repositories.set(`${name}@${version}`, url);
      }
    }
  }
  return repositories;
}

function packageDirs(modules: string): string[] {
  if (!existsSync(modules)) {
    return [];
  }
  return readdirSync(modules, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) => {
      const dir = join(modules, name);
      if (name.startsWith('@')) {
        return packageDirs(dir);
      }
      return existsSync(join(dir, 'package.json')) ? [dir] : [];
    });
}
