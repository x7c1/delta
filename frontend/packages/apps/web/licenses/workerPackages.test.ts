import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { build } from 'vite';
import type { NpmPackage } from './mergeLicenses';
import { workerPackages } from './workerPackages';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'delta-worker-packages-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

function writePackage(name: string) {
  write(
    `node_modules/${name}/package.json`,
    JSON.stringify({ name, version: '1.0.0', license: 'MIT', main: 'index.js' }),
  );
  write(`node_modules/${name}/index.js`, `export const name = '${name}';`);
  write(`node_modules/${name}/LICENSE`, `licence of ${name}`);
}

it('lists a package only a worker imports next to those Vite lists', async () => {
  writePackage('page-only');
  writePackage('worker-only');
  write('index.html', '<script type="module" src="/main.js"></script>');
  write(
    'main.js',
    `import { name } from 'page-only';
     console.log(name, new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));`,
  );
  write('worker.js', `import { name } from 'worker-only'; postMessage(name);`);

  const { main, worker } = workerPackages('list.json');
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [main],
    worker: { plugins: () => [worker] },
    build: { license: { fileName: 'list.json' } },
  });

  const list: NpmPackage[] = JSON.parse(
    readFileSync(join(root, 'dist/list.json'), 'utf8'),
  );
  const byName = new Map(list.map((entry) => [entry.name, entry]));
  expect([...byName.keys()].sort()).toEqual(['page-only', 'worker-only']);
  expect(byName.get('worker-only')).toEqual({
    name: 'worker-only',
    version: '1.0.0',
    identifier: 'MIT',
    text: 'licence of worker-only',
  });
});
