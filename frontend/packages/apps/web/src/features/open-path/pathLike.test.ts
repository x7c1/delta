import { describe, expect, it } from 'vitest';
import { isPathLike } from './pathLike';

describe('isPathLike', () => {
  it.each(['/tmp/a.png', '/tmp/with space.png', '~/notes', 'src/a.ts:12', 'README.md', '.gitignore'])(
    'takes %s for a path',
    (text) => expect(isPathLike(text)).toBe(true),
  );

  it.each(['make dev', 'https://example.com/a', 'useState', '/', 'cat src/a.ts', '/tmp/a\n/tmp/b'])(
    'does not take %s for a path',
    (text) => expect(isPathLike(text)).toBe(false),
  );
});
