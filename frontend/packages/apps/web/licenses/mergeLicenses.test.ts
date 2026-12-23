import { describe, expect, it } from 'vitest';
import {
  type CargoAboutReport,
  type Crate,
  LicenseProblems,
  mergeLicenses,
  type MergeInput,
} from './mergeLicenses';

const MIT = 'MIT License\n\nCopyright (c) 2020 Someone\n\nPermission is granted.';
const MIT_TEMPLATE =
  'MIT License\n\nCopyright (c) <year> <copyright holders>\n\nPermission is granted.';
const GPL = 'GNU GENERAL PUBLIC LICENSE\nVersion 3';

function crate(name: string, overrides: Partial<Crate> = {}): Crate {
  return {
    name,
    version: '1.0.0',
    source: 'registry+https://github.com/rust-lang/crates.io-index',
    license: 'MIT',
    repository: `https://github.com/example/${name}`,
    manifest_path: `/home/someone/.cargo/registry/src/${name}-1.0.0/Cargo.toml`,
    ...overrides,
  };
}

/** One licence text and the crates under it, as cargo-about reports them. */
function report(
  ...entries: { crate: Crate; text: string; id?: string; standard?: true }[]
): CargoAboutReport {
  return {
    crates: entries.map((entry) => ({ package: entry.crate, license: 'MIT' })),
    licenses: entries.map(({ crate, text, id = 'MIT', standard }) => ({
      id,
      text,
      source_path: standard ? null : crate.manifest_path.replace('Cargo.toml', 'LICENSE'),
      used_by: [{ crate }],
    })),
  };
}

const STD = { version: '1.100.1', text: 'Copyright notices for The Rust Standard Library' };

/**
 * Lenient unless a test asks otherwise: `strict` only decides whether a
 * missing Rust list or standard library notice is a problem.
 */
function merge(overrides: Partial<MergeInput> = {}) {
  return mergeLicenses({
    strict: false,
    npm: [],
    rust: [],
    rustStandardLibrary: null,
    delta: { license: 'GPL-3.0-only', text: GPL },
    allowedNpmLicenses: ['MIT', 'ISC', 'GPL-3.0-or-later'],
    supplement: {
      notices: { npm: {}, cargo: {} },
      unlistedNpmPackages: [],
      chosen: { npm: {}, cargo: {} },
    },
    readNotice: (file) => `Copyright from ${file}`,
    crateLicenseFiles: () => [],
    npmRepository: () => undefined,
    ...overrides,
  });
}

function problemsOf(overrides: Partial<MergeInput>): string[] {
  try {
    merge(overrides);
  } catch (error) {
    if (error instanceof LicenseProblems) {
      return error.problems;
    }
    throw error;
  }
  throw new Error('the merge was expected to fail');
}

const react = { name: 'react', version: '19.0.0', identifier: 'MIT', text: MIT };

describe('mergeLicenses', () => {
  it('merges npm and Rust packages and stores identical texts once', () => {
    const { list } = merge({
      strict: true,
      rustStandardLibrary: STD,
      npm: [react],
      rust: [report({ crate: crate('serde'), text: `${MIT.replaceAll('\n', '\r\n')}\r\n` })],
      npmRepository: (name) => `git+https://github.com/facebook/${name}.git`,
    });
    expect(list).toEqual({
      complete: true,
      delta: { license: 'GPL-3.0-only', text: 0 },
      packages: [
        {
          ecosystem: 'cargo',
          name: 'Rust standard library',
          version: '1.100.1',
          license: 'MIT OR Apache-2.0',
          url: 'https://github.com/rust-lang/rust/tree/1.100.1/library',
          texts: [1],
        },
        {
          ecosystem: 'npm',
          name: 'react',
          version: '19.0.0',
          license: 'MIT',
          url: 'https://github.com/facebook/react',
          texts: [2],
        },
        {
          ecosystem: 'cargo',
          name: 'serde',
          version: '1.0.0',
          license: 'MIT',
          url: 'https://github.com/example/serde',
          texts: [2],
        },
      ],
      texts: [GPL, STD.text, MIT],
    });
  });

  it('lists a crate both binaries use once', () => {
    const one = report({ crate: crate('serde'), text: MIT });
    const { list } = merge({ rust: [one, one] });
    expect(list.packages).toHaveLength(1);
    expect(list.packages[0].texts).toEqual([1]);
  });

  it('links to the registry when a package names no repository', () => {
    const { list } = merge({
      npm: [react],
      rust: [report({ crate: crate('serde', { repository: null }), text: MIT })],
    });
    expect(list.packages.map(({ url }) => url)).toEqual([
      'https://www.npmjs.com/package/react/v/19.0.0',
      'https://crates.io/crates/serde/1.0.0',
    ]);
  });

  it('leaves out Delta’s own packages and every local path', () => {
    const own = crate('workspace-fs', { source: null, license: 'GPL-3.0-only' });
    const { list } = merge({
      npm: [{ name: '@delta/model', version: '0.1.0' }, react],
      rust: [
        report(
          { crate: own, text: GPL, standard: true },
          { crate: crate('serde'), text: MIT },
        ),
      ],
    });
    expect(list.packages.map(({ name }) => name)).toEqual(['react', 'serde']);
    expect(JSON.stringify(list)).not.toContain('/home/');
  });

  it('fails naming the package on a licence outside the allowed list', () => {
    expect(
      problemsOf({
        npm: [
          react,
          { ...react, name: 'left', identifier: 'BUSL-1.1' },
          { ...react, name: 'right', identifier: undefined },
        ],
      }),
    ).toEqual([
      'npm left@19.0.0: licence BUSL-1.1 is not allowed',
      'npm right@19.0.0: names no licence',
    ]);
  });

  it('fails naming the package on a missing text', () => {
    expect(
      problemsOf({
        npm: [{ ...react, text: undefined }],
        rust: [
          { crates: [{ package: crate('serde'), license: 'MIT' }], licenses: [] },
        ],
      }),
    ).toEqual([
      expect.stringContaining('npm react@19.0.0: no licence text'),
      expect.stringContaining('cargo serde@1.0.0: no licence text'),
    ]);
  });

  it('fails naming the package on an unfilled placeholder', () => {
    expect(
      problemsOf({
        npm: [{ ...react, text: MIT_TEMPLATE }],
        rust: [report({ crate: crate('serde'), text: MIT_TEMPLATE })],
      }),
    ).toEqual([
      'npm react@19.0.0: licence text has an unfilled <year>',
      'cargo serde@1.0.0: licence text has an unfilled <year>',
    ]);
  });

  describe('without the Rust list', () => {
    it('marks the list of a local build incomplete', () => {
      const { list } = merge({ npm: [react], rust: null, rustStandardLibrary: STD });
      expect(list.complete).toBe(false);
      expect(list.packages.map(({ name }) => name)).toEqual([
        'Rust standard library',
        'react',
      ]);
    });

    it('fails a release build', () => {
      expect(
        problemsOf({ strict: true, npm: [react], rust: null, rustStandardLibrary: STD }),
      ).toEqual([expect.stringContaining('the Rust packages are missing')]);
    });
  });

  describe('without the standard library’s notice', () => {
    it('leaves the entry out of a local build and marks the list incomplete', () => {
      const { list } = merge({ npm: [react], rust: [report({ crate: crate('serde'), text: MIT })] });
      expect(list.complete).toBe(false);
      expect(list.packages.map(({ name }) => name)).toEqual(['react', 'serde']);
    });

    it('fails a release build, naming what is missing', () => {
      expect(problemsOf({ strict: true, npm: [react] })).toEqual([
        expect.stringContaining('the Rust standard library is missing'),
      ]);
    });
  });

  describe('where cargo-about gives the standard text', () => {
    const standard = (name: string, id = 'MIT', text = MIT_TEMPLATE) => [
      report({ crate: crate(name), text, id, standard: true }),
    ];
    const textsOf = ({ list }: ReturnType<typeof merge>) =>
      list.packages[0].texts.map((index) => list.texts[index]);

    it('uses the crate’s own licence file', () => {
      const merged = merge({
        rust: standard('aws-lc-sys'),
        crateLicenseFiles: () => [{ name: 'LICENSE', text: MIT }],
      });
      expect(textsOf(merged)).toEqual([MIT]);
    });

    it('prefers the file named after the licence', () => {
      const merged = merge({
        rust: standard('ryu'),
        crateLicenseFiles: () => [
          { name: 'LICENSE_APACHE-2.0', text: 'the other licence' },
          { name: 'LICENSE_MIT', text: MIT },
        ],
      });
      expect(textsOf(merged)).toEqual([MIT]);
    });

    it('adds the standard text to a file that only refers to it', () => {
      const apache = `Apache License\n${'terms '.repeat(50)}end`;
      const merged = merge({
        rust: standard('serial2', 'Apache-2.0', apache),
        crateLicenseFiles: () => [
          { name: 'LICENSE-APACHE', text: 'Copyright 2021, Someone' },
        ],
      });
      expect(textsOf(merged)).toEqual(['Copyright 2021, Someone', apache]);
    });

    it('asks for a supplement when the crate has no file', () => {
      expect(problemsOf({ rust: standard('objc2') })).toEqual([
        expect.stringContaining('cargo objc2@1.0.0: no licence text'),
      ]);
    });
  });

  describe('the supplement', () => {
    const supplement = {
      notices: {
        npm: { 'is-node-process': 'node.txt', gone: 'gone.txt' },
        cargo: { objc2: 'objc2.txt' },
      },
      unlistedNpmPackages: [],
      chosen: { npm: { elkjs: 'GPL-3.0-or-later' as const }, cargo: {} },
    };

    it('gives the notices the packages lack, and reports unused ones', () => {
      const { list, unusedNotices } = merge({
        supplement,
        npm: [{ name: 'is-node-process', version: '1.2.0', identifier: 'MIT' }],
        rust: [report({ crate: crate('objc2'), text: MIT_TEMPLATE, standard: true })],
      });
      expect(list.texts).toEqual([
        GPL,
        'Copyright from node.txt',
        'Copyright from objc2.txt',
      ]);
      expect(unusedNotices).toEqual(['npm gone']);
    });

    it('replaces a template the package ships unfilled', () => {
      const { list } = merge({
        supplement,
        npm: [
          {
            name: 'is-node-process',
            version: '1.2.0',
            identifier: 'MIT',
            text: MIT_TEMPLATE,
          },
        ],
        rust: [report({ crate: crate('objc2'), text: MIT_TEMPLATE })],
      });
      expect(list.texts).toEqual([
        GPL,
        'Copyright from node.txt',
        'Copyright from objc2.txt',
      ]);
    });

    it('states the chosen licence and puts its text first', () => {
      const { list } = merge({
        supplement,
        npm: [
          {
            name: 'elkjs',
            version: '0.12.2',
            identifier: 'EPL-2.0 OR GPL-3.0-or-later',
            text: 'EPL',
          },
        ],
      });
      expect(list.packages[0]).toMatchObject({
        license: 'EPL-2.0 OR GPL-3.0-or-later',
        chosenLicense: 'GPL-3.0-or-later',
      });
      expect(list.packages[0].texts.map((i) => list.texts[i])).toEqual([GPL, 'EPL']);
    });
  });
});
