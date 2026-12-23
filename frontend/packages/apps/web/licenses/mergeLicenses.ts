import type {
  LicensedPackage,
  LicenseList,
} from '../src/features/settings/about/licenseList.ts';
import { findPlaceholder } from './placeholders.ts';
import type { RustStandardLibrary } from './rustStandardLibrary.ts';
import { sourceUrl } from './sourceUrl.ts';
import { isAllowed } from './spdx.ts';

type Ecosystem = LicensedPackage['ecosystem'];

/** An entry of the JSON Vite's `build.license` writes. */
export interface NpmPackage {
  name: string;
  version: string;
  /** The manifest's `license`. */
  identifier?: string;
  /** The licence file; absent when the package ships none. */
  text?: string;
}

/** The part of a crate's manifest the merge reads from cargo-about's JSON. */
export interface Crate {
  name: string;
  version: string;
  /** The registry; null for a crate of this workspace. */
  source: string | null;
  license: string | null;
  repository: string | null;
  manifest_path: string;
}

/** The part of `cargo-about generate --format json` the merge reads. */
export interface CargoAboutReport {
  crates: { package: Crate; license: string }[];
  licenses: {
    /** SPDX identifier. */
    id: string;
    text: string;
    /** Null when no licence file was found and `text` is the standard one. */
    source_path: string | null;
    used_by: { crate: Crate }[];
  }[];
}

export interface Supplement {
  /** Package name → the file in `notices/` with its licence text. */
  notices: Record<Ecosystem, Record<string, string>>;
  /** npm packages in the output that Vite does not list. */
  unlistedNpmPackages: string[];
  /**
   * Package name → the licence Delta takes it under, for a package whose
   * offered licences include one Delta cannot use.
   */
  chosen: Record<Ecosystem, Record<string, 'GPL-3.0-or-later'>>;
}

export interface LicenseFile {
  name: string;
  text: string;
}

export interface MergeInput {
  /**
   * Fail, rather than give an incomplete list, when `rust` or
   * `rustStandardLibrary` is null.
   */
  strict: boolean;
  npm: NpmPackage[];
  /** One report per shipped binary; null when cargo-about is not installed. */
  rust: CargoAboutReport[] | null;
  /** The toolchain's notice; null when it cannot be found. */
  rustStandardLibrary: RustStandardLibrary | null;
  delta: { license: string; text: string };
  allowedNpmLicenses: readonly string[];
  supplement: Supplement;
  readNotice: (file: string) => string;
  /** The licence files at the root of a crate's source. */
  crateLicenseFiles: (crate: Crate) => LicenseFile[];
  /** The `repository` of an npm package's manifest. */
  npmRepository: (name: string, version: string) => string | undefined;
}

const RUST_STANDARD_LIBRARY = 'Rust standard library';

/** Everything wrong with the collected licences, one line per finding. */
export class LicenseProblems extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(problems.join('\n'));
    this.name = 'LicenseProblems';
    this.problems = problems;
  }
}

/** A package before its texts are replaced by indices. */
type Draft = Omit<LicensedPackage, 'texts'> & { texts: string[] };

/**
 * Merges Vite's and cargo-about's lists into the one the app shows.
 *
 * @throws {LicenseProblems} naming every package whose licence is not allowed
 * or whose text is missing or a template nobody filled in.
 */
export function mergeLicenses(input: MergeInput): {
  list: LicenseList;
  /** Supplement entries nothing needed. */
  unusedNotices: string[];
} {
  const problems: string[] = [];
  if (input.rust === null && input.strict) {
    problems.push('the Rust packages are missing: cargo-about did not run');
  }
  if (input.rustStandardLibrary === null && input.strict) {
    problems.push(
      "the Rust standard library is missing: the toolchain's notice was not found",
    );
  }

  const usedNotices = new Set<string>();
  const notice = (ecosystem: Ecosystem, name: string): string[] => {
    const notices = input.supplement.notices[ecosystem];
    if (!Object.hasOwn(notices, name)) {
      return [];
    }
    usedNotices.add(`${ecosystem} ${name}`);
    return [input.readNotice(notices[name])];
  };

  const drafts = [
    ...npmDrafts(input, notice, problems),
    ...crateDrafts(input, notice),
    ...standardLibraryDrafts(input.rustStandardLibrary),
  ];
  for (const draft of drafts) {
    const filled = draft.texts.filter(
      (text) => findPlaceholder(text) === undefined,
    );
    if (filled.length < draft.texts.length) {
      // The package ships a template nobody filled in: a supplied notice
      // replaces it. Without one, the template stays and is reported.
      const supplied = notice(draft.ecosystem, draft.name);
      if (supplied.length > 0) {
        draft.texts = [...filled, ...supplied];
      }
    }
    const chosen = input.supplement.chosen[draft.ecosystem];
    if (Object.hasOwn(chosen, draft.name)) {
      draft.chosenLicense = chosen[draft.name];
      // Delta's own licence text is that of GPL version 3. First, because it
      // is the one that applies.
      draft.texts.unshift(input.delta.text);
    }
    problems.push(...textProblems(draft));
  }
  if (problems.length > 0) {
    throw new LicenseProblems(problems);
  }

  const texts: string[] = [];
  const indices = new Map<string, number>();
  const intern = (raw: string): number => {
    const text = normalizeText(raw);
    const known = indices.get(text);
    if (known !== undefined) {
      return known;
    }
    indices.set(text, texts.length);
    return texts.push(text) - 1;
  };

  const list: LicenseList = {
    complete: input.rust !== null && input.rustStandardLibrary !== null,
    delta: { license: input.delta.license, text: intern(input.delta.text) },
    packages: drafts.sort(byNameAndVersion).map((draft) => ({
      ...draft,
      texts: [...new Set(draft.texts.map(intern))],
    })),
    texts,
  };
  return { list, unusedNotices: unusedNotices(input, usedNotices) };
}

function npmDrafts(
  input: MergeInput,
  notice: (ecosystem: Ecosystem, name: string) => string[],
  problems: string[],
): Draft[] {
  const drafts = new Map<string, Draft>();
  for (const { name, version, identifier, text } of input.npm) {
    if (name.startsWith('@delta/')) {
      continue;
    }
    if (identifier === undefined) {
      problems.push(`npm ${name}@${version}: names no licence`);
    } else if (!isAllowed(identifier, input.allowedNpmLicenses)) {
      problems.push(
        `npm ${name}@${version}: licence ${identifier} is not allowed`,
      );
    }
    drafts.set(`${name}@${version}`, {
      ecosystem: 'npm',
      name,
      version,
      license: identifier ?? '',
      url:
        sourceUrl(input.npmRepository(name, version)) ??
        `https://www.npmjs.com/package/${name}/v/${version}`,
      texts: text ? [text] : notice('npm', name),
    });
  }
  return [...drafts.values()];
}

/** cargo-about itself checks the crates' licences (`backend/about.toml`). */
function crateDrafts(
  input: MergeInput,
  notice: (ecosystem: Ecosystem, name: string) => string[],
): Draft[] {
  const drafts = new Map<string, Draft>();
  for (const report of input.rust ?? []) {
    for (const { package: crate, license } of report.crates) {
      const key = `${crate.name}@${crate.version}`;
      if (crate.source === null || drafts.has(key)) {
        continue;
      }
      drafts.set(key, {
        ecosystem: 'cargo',
        name: crate.name,
        version: crate.version,
        license: (crate.license ?? license).replace(/\s+/g, ' '),
        url:
          sourceUrl(crate.repository ?? undefined) ??
          `https://crates.io/crates/${crate.name}/${crate.version}`,
        texts: [],
      });
    }
    for (const { id, text, source_path, used_by } of report.licenses) {
      for (const { crate } of used_by) {
        const draft = drafts.get(`${crate.name}@${crate.version}`);
        if (draft === undefined) {
          continue;
        }
        if (source_path !== null) {
          draft.texts.push(text);
          continue;
        }
        // The standard text names no copyright holder.
        const own = licenseFilesFor(id, input.crateLicenseFiles(crate));
        draft.texts.push(
          ...(own.length > 0 ? own : notice('cargo', crate.name)),
        );
        // Some crates' files hold only a short notice that refers to the
        // licence, which then has to be given in full as well.
        if (own.length > 0 && own.every((file) => file.length < text.length / 2)) {
          draft.texts.push(text);
        }
      }
    }
  }
  return [...drafts.values()];
}

/** The standard library, which cargo-about does not report. */
function standardLibraryDrafts(
  library: RustStandardLibrary | null,
): Draft[] {
  if (library === null) {
    return [];
  }
  return [
    {
      ecosystem: 'cargo',
      name: RUST_STANDARD_LIBRARY,
      version: library.version,
      // Its own licence; the notice gives those of the parts it vendors.
      license: 'MIT OR Apache-2.0',
      url: `https://github.com/rust-lang/rust/tree/${library.version}/library`,
      texts: [library.text],
    },
  ];
}

/**
 * Of a crate's licence files, the ones named after the licence `id`
 * (`LICENSE-APACHE` for `Apache-2.0`), or all of them when none is.
 */
function licenseFilesFor(id: string, files: LicenseFile[]): string[] {
  const family = id.split('-')[0].toUpperCase();
  const named = files.filter(({ name }) =>
    name.toUpperCase().split(/[^A-Z]+/).includes(family),
  );
  return (named.length > 0 ? named : files).map(({ text }) => text);
}

function textProblems({ ecosystem, name, version, texts }: Draft): string[] {
  const subject = `${ecosystem} ${name}@${version}`;
  if (!texts.some((text) => text.trim() !== '')) {
    return [
      `${subject}: no licence text with its copyright notice; add it to the supplement`,
    ];
  }
  return texts.flatMap((text) => {
    const placeholder = findPlaceholder(text);
    return placeholder === undefined
      ? []
      : [`${subject}: licence text has an unfilled ${placeholder}`];
  });
}

function unusedNotices(input: MergeInput, used: Set<string>): string[] {
  const collected: Ecosystem[] = input.rust === null ? ['npm'] : ['npm', 'cargo'];
  return collected
    .flatMap((ecosystem) =>
      Object.keys(input.supplement.notices[ecosystem]).map(
        (name) => `${ecosystem} ${name}`,
      ),
    )
    .filter((entry) => !used.has(entry));
}

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
}

/** By code unit, not locale, so every machine writes the same file. */
function byNameAndVersion(a: Draft, b: Draft): number {
  const key = ({ name, version, ecosystem }: Draft) =>
    `${name}\0${version}\0${ecosystem}`;
  return key(a) < key(b) ? -1 : 1;
}
