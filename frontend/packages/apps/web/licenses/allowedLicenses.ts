/**
 * The licences an npm package in the bundle may be under, as SPDX
 * identifiers: those in use today, each compatible with Delta's GPL-3.0-only.
 * The Rust counterpart is `accepted` in `backend/about.toml`.
 * docs/guides/development/README.md ("Third-party licences") says what to do
 * when a licence is refused.
 */
export const ALLOWED_NPM_LICENSES: readonly string[] = [
  'MIT',
  'ISC',
  'BSD-3-Clause',
  'GPL-3.0-or-later',
];
