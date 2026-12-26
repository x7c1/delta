import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { keepSourceMaps } from './keepSourceMaps';

let root: string;
let dist: string;
let store: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'delta-keep-maps-'));
  dist = join(root, 'dist');
  store = join(root, 'cache/maps');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(join(dist, 'assets/index-a1.js'), 'code');
  writeFileSync(join(dist, 'assets/index-a1.js.map'), 'map of a1');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function putInStore(name: string, daysOld: number) {
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, name), 'old');
  const time = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000);
  utimesSync(join(store, name), time, time);
}

it('moves the maps out of the build output, next to those of other builds', () => {
  putInStore('index-b2.js.map', 1);

  expect(keepSourceMaps(dist, store)).toEqual({ kept: ['index-a1.js.map'], dropped: [] });

  expect(readdirSync(dist, { recursive: true }).sort()).toEqual([
    'assets',
    'assets/index-a1.js',
    'index.html',
  ]);
  expect(readdirSync(store).sort()).toEqual(['index-a1.js.map', 'index-b2.js.map']);
  expect(readFileSync(join(store, 'index-a1.js.map'), 'utf8')).toBe('map of a1');
});

it('drops the maps no build made in the last 90 days, and only maps', () => {
  putInStore('index-old.js.map', 91);
  putInStore('index-half.js.map.12.tmp', 91);
  putInStore('index-recent.js.map', 89);
  putInStore('notes.txt', 91);
  // An old map this build makes again is kept.
  putInStore('index-a1.js.map', 91);

  const { dropped } = keepSourceMaps(dist, store);

  expect(dropped.sort()).toEqual(['index-half.js.map.12.tmp', 'index-old.js.map']);
  expect(readdirSync(store).sort()).toEqual([
    'index-a1.js.map',
    'index-recent.js.map',
    'notes.txt',
  ]);
});

it('fails when a map is left in the build output', () => {
  writeFileSync(join(dist, 'assets/index-a1.css.map'), 'map');
  expect(() => keepSourceMaps(dist, store)).toThrow(/left .*: assets\/index-a1\.css\.map/);
});

it('fails when a JavaScript file has no map', () => {
  writeFileSync(join(dist, 'assets/worker-c3.js'), 'code');
  expect(() => keepSourceMaps(dist, store)).toThrow(/no source map for assets\/worker-c3\.js/);
  expect(existsSync(store)).toBe(false);
});
