import { expect, it } from 'vitest';
import { sourceMapsDir } from './sourceMapsDir';

it('is in the user cache directory of the platform', () => {
  expect(sourceMapsDir({}, 'linux', '/home/me')).toBe('/home/me/.cache/delta-source-maps');
  expect(sourceMapsDir({ XDG_CACHE_HOME: '/var/me' }, 'linux', '/home/me')).toBe(
    '/var/me/delta-source-maps',
  );
  expect(sourceMapsDir({ XDG_CACHE_HOME: 'relative' }, 'linux', '/home/me')).toBe(
    '/home/me/.cache/delta-source-maps',
  );
  expect(sourceMapsDir({}, 'darwin', '/Users/me')).toBe(
    '/Users/me/Library/Caches/delta-source-maps',
  );
});

it('is the directory the environment names, which must be absolute', () => {
  expect(sourceMapsDir({ DELTA_SOURCE_MAPS_DIR: '/maps' }, 'linux', '/home/me')).toBe('/maps');
  expect(() => sourceMapsDir({ DELTA_SOURCE_MAPS_DIR: 'maps' }, 'linux', '/home/me')).toThrow(
    /absolute path: maps/,
  );
});
