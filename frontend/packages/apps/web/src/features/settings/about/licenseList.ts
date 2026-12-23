/**
 * The licence list the web build puts in `dist/`: the contract between the
 * script that writes it (`licenses/collect.ts`) and the About pane that
 * shows it. Kept free of imports, because Node runs the script directly.
 */

/** The list's file name, at the root of the site. */
export const LICENSE_LIST_FILE = 'third-party-licenses.json';

export interface LicensedPackage {
  ecosystem: 'npm' | 'cargo';
  name: string;
  version: string;
  /** The SPDX expression the package is offered under. */
  license: string;
  /** Which of the licences in `license` Delta uses, where the choice matters. */
  chosenLicense?: string;
  /** Where the package's source is. */
  url: string;
  /** Indices into {@link LicenseList.texts}; at least one. */
  texts: number[];
}

export interface LicenseList {
  /**
   * False when the build left out the Rust packages or the Rust standard
   * library.
   */
  complete: boolean;
  /** Delta's own licence. */
  delta: { license: string; text: number };
  packages: LicensedPackage[];
  /** Every distinct licence text, once. */
  texts: string[];
}

/** Whether a parsed answer has the shape of a list. */
export function isLicenseList(value: unknown): value is LicenseList {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const list = value as Partial<Record<keyof LicenseList, unknown>>;
  return (
    typeof list.complete === 'boolean' &&
    typeof list.delta === 'object' &&
    list.delta !== null &&
    Array.isArray(list.packages) &&
    Array.isArray(list.texts)
  );
}
