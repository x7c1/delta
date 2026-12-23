import type { Supplement } from './mergeLicenses.ts';

/**
 * What the collected data lacks, added by hand. Each notice is a file in
 * `notices/`, copied from the package's repository, because the published
 * package carries no licence file; an exception says so at its entry.
 * docs/guides/development/README.md ("Third-party licences") says when an
 * entry is needed.
 */
export const SUPPLEMENT: Supplement = {
  notices: {
    cargo: {
      'alloc-stdlib': 'alloc-stdlib.txt',
      block2: 'objc2.txt',
      dispatch2: 'objc2.txt',
      dlopen2: 'dlopen2.txt',
      dlopen2_derive: 'dlopen2.txt',
      include_dir: 'include_dir.txt',
      include_dir_macros: 'include_dir.txt',
      objc2: 'objc2.txt',
      'objc2-app-kit': 'objc2.txt',
      'objc2-core-foundation': 'objc2.txt',
      'objc2-encode': 'objc2.txt',
      'objc2-exception-helper': 'objc2.txt',
      'objc2-foundation': 'objc2.txt',
      'objc2-quartz-core': 'objc2.txt',
      'objc2-uniform-type-identifiers': 'objc2.txt',
      'objc2-web-kit': 'objc2.txt',
      'ts-rs': 'ts-rs.txt',
      'ts-rs-macros': 'ts-rs.txt',
    },
    npm: {
      // Its repository has no licence file or copyright notice either, so this
      // is the standard text under a note that says so.
      'is-node-process': 'is-node-process.txt',
      'react-compiler-runtime': 'react.txt',
    },
  },
  // Its base styles are compiled into the CSS, which Vite's list, made from
  // the JavaScript modules, does not see.
  unlistedNpmPackages: ['tailwindcss'],
  // Offered under `EPL-2.0 OR GPL-3.0-or-later`. EPL-2.0 is not compatible
  // with Delta's GPL-3.0-only; the package ships the EPL text alone, so the
  // GPL's is added.
  chosen: { npm: { elkjs: 'GPL-3.0-or-later' }, cargo: {} },
};
