import { describe, expect, it } from 'vitest';
import {
  findRustStandardLibrary,
  NOTICE_PATH,
  type Toolchain,
} from './rustStandardLibrary';

const SYSROOT = '/home/someone/.rustup/toolchains/1.100.1-x86_64-unknown-linux-gnu';
const NOTICE = `<html><head><title>Copyright notices</title></head><body>
<h1>Copyright notices for The Rust Standard Library</h1>
<p>Dual-licensed under Apache 2.0 and MIT terms.</p></body></html>`;

function toolchain(overrides: Partial<Toolchain> = {}): Toolchain {
  return {
    rustc: (args) =>
      args[0] === '--version'
        ? 'rustc 1.100.1 (20ddd0171 2026-11-25)\n'
        : `${SYSROOT}\n`,
    readFile: (path) => (path === `${SYSROOT}/${NOTICE_PATH}` ? NOTICE : undefined),
    machinePaths: ['/home/someone', '/home/someone/delta'],
    ...overrides,
  };
}

describe('findRustStandardLibrary', () => {
  it('reads the notice under the sysroot as text, with the rustc version', () => {
    expect(findRustStandardLibrary(toolchain())).toEqual({
      found: {
        version: '1.100.1',
        text:
          'Copyright notices for The Rust Standard Library\n\n' +
          'Dual-licensed under Apache 2.0 and MIT terms.',
      },
    });
  });

  it('is missing without rustc', () => {
    expect(findRustStandardLibrary(toolchain({ rustc: () => undefined }))).toEqual({
      missing: 'rustc did not run',
    });
  });

  it('is missing without the notice under the sysroot', () => {
    expect(
      findRustStandardLibrary(toolchain({ readFile: () => undefined })),
    ).toEqual({ missing: `${SYSROOT}/${NOTICE_PATH} does not exist` });
  });

  it.each([
    ['the sysroot', `<p>Built in ${SYSROOT}/lib.</p>`, SYSROOT],
    ['the home directory', '<p>See /home/someone/notes.</p>', '/home/someone'],
  ])('refuses a notice that gives %s', (_name, html, leaked) => {
    const lookup = findRustStandardLibrary(toolchain({ readFile: () => html }));
    expect(lookup).toHaveProperty('problem');
    expect('problem' in lookup && lookup.problem).toContain(leaked);
  });

  it('refuses a notice with no text', () => {
    expect(
      findRustStandardLibrary(toolchain({ readFile: () => '<html></html>' })),
    ).toHaveProperty('problem');
  });
});
