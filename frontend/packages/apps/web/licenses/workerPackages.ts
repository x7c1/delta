import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import type { NpmPackage } from './mergeLicenses.ts';

/**
 * Adds the packages bundled into Web Workers to the list Vite's
 * `build.license` writes to `fileName`. A worker is bundled by a build of its
 * own, which that list does not cover, so a package only a worker imports
 * would be missing from it. Give `worker` to `worker.plugins` and `main` to
 * `plugins`.
 */
export function workerPackages(fileName: string): {
  worker: Plugin;
  main: Plugin;
} {
  const packages = new Map<string, NpmPackage>();
  return {
    worker: {
      name: 'delta-worker-packages:collect',
      apply: 'build',
      generateBundle(_options, bundle) {
        for (const output of Object.values(bundle)) {
          if (output.type !== 'chunk') {
            continue;
          }
          for (const id of output.moduleIds) {
            const found = bundledPackage(id);
            if (found !== undefined) {
              packages.set(`${found.name}@${found.version}`, found);
            }
          }
        }
      },
    },
    main: {
      name: 'delta-worker-packages:write',
      apply: 'build',
      writeBundle({ dir }) {
        if (dir === undefined) {
          this.error('The licence list needs an output directory.');
        }
        const file = join(dir, fileName);
        const listed: NpmPackage[] = JSON.parse(readFileSync(file, 'utf8'));
        const merged = new Map([
          ...packages,
          ...listed.map((entry) => [`${entry.name}@${entry.version}`, entry] as const),
        ]);
        writeFileSync(file, JSON.stringify([...merged.values()], null, 2));
      },
    },
  };
}

/** The npm package a bundled module belongs to; undefined for Delta's own. */
function bundledPackage(moduleId: string): NpmPackage | undefined {
  if (moduleId.startsWith('\0') || !moduleId.includes('/node_modules/')) {
    return undefined;
  }
  let dir = dirname(moduleId.replace(/\?.*$/, ''));
  // A package may hold nested package.json files without a name, which only
  // set the module type of a directory.
  while (dir !== dirname(dir)) {
    const found = readNpmPackage(dir);
    if (found !== undefined) {
      return found;
    }
    dir = dirname(dir);
  }
  return undefined;
}

/** The package in `dir`, in the form Vite's list has. */
export function readNpmPackage(dir: string): NpmPackage | undefined {
  const manifestPath = join(dir, 'package.json');
  if (!existsSync(manifestPath)) {
    return undefined;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (typeof manifest.name !== 'string' || typeof manifest.version !== 'string') {
    return undefined;
  }
  const licenseFile = readdirSync(dir).find((file) =>
    /^(licen[sc]e|copying)/i.test(file),
  );
  return {
    name: manifest.name,
    version: manifest.version,
    identifier:
      typeof manifest.license === 'string' ? manifest.license : undefined,
    text:
      licenseFile === undefined
        ? undefined
        : readFileSync(join(dir, licenseFile), 'utf8'),
  };
}
