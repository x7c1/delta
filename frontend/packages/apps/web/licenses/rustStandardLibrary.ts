import { htmlToText } from './htmlToText.ts';

/**
 * The notice the `rustc` component installs under the sysroot, for the
 * standard library and the crates it vendors.
 */
export const NOTICE_PATH = 'share/doc/rust/COPYRIGHT-library.html';

/** The standard library compiled into every binary, as the list gives it. */
export interface RustStandardLibrary {
  /** The rustc version, e.g. `1.100.1`. */
  version: string;
  /** The notice as plain text. */
  text: string;
}

/** What the lookup needs from the machine; injected so that tests need none. */
export interface Toolchain {
  /** `rustc`'s standard output; undefined when rustc cannot be run. */
  rustc: (args: string[]) => string | undefined;
  /** A file's content; undefined when it does not exist. */
  readFile: (path: string) => string | undefined;
  /** Absolute paths of the build machine the text must not give away. */
  machinePaths: string[];
}

export type Lookup =
  | { found: RustStandardLibrary }
  /** Why the notice cannot be read: the list then leaves the entry out. */
  | { missing: string }
  /** The notice was read but cannot be shipped. */
  | { problem: string };

/** Reads the notice of the toolchain `rustc` resolves to. */
export function findRustStandardLibrary(toolchain: Toolchain): Lookup {
  const versionLine = toolchain.rustc(['--version']);
  const sysroot = toolchain.rustc(['--print', 'sysroot'])?.trim();
  if (versionLine === undefined || sysroot === undefined || sysroot === '') {
    return { missing: 'rustc did not run' };
  }
  const version = /^rustc (\S+)/.exec(versionLine.trim())?.[1];
  if (version === undefined) {
    return { missing: `rustc --version gave no version: ${versionLine.trim()}` };
  }
  const path = `${sysroot.replace(/[\\/]+$/, '')}/${NOTICE_PATH}`;
  const html = toolchain.readFile(path);
  if (html === undefined) {
    return { missing: `${path} does not exist` };
  }
  const text = htmlToText(html);
  if (text.trim() === '') {
    return { problem: `${path} holds no text` };
  }
  const leaked = [sysroot, ...toolchain.machinePaths].find(
    (machinePath) => machinePath.length > 1 && text.includes(machinePath),
  );
  if (leaked !== undefined) {
    return {
      problem: `${path} gives the build machine's path ${leaked}, which the list must not ship`,
    };
  }
  return { found: { version, text } };
}
