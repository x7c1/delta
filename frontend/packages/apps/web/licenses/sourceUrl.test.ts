import { expect, it } from 'vitest';
import { sourceUrl } from './sourceUrl';

it.each([
  ['git+https://github.com/facebook/react.git', 'https://github.com/facebook/react'],
  ['git://github.com/a/b.git', 'https://github.com/a/b'],
  ['git+ssh://git@github.com/a/b.git', 'https://github.com/a/b'],
  ['git@github.com:a/b.git', 'https://github.com/a/b'],
  ['http://github.com/a/b', 'https://github.com/a/b'],
  ['a/b', 'https://github.com/a/b'],
  ['github:a/b', 'https://github.com/a/b'],
  ['https://gitlab.com/a/b', 'https://gitlab.com/a/b'],
  ['javascript:alert(1)', undefined],
  [undefined, undefined],
])('sourceUrl(%j) is %j', (repository, expected) => {
  expect(sourceUrl(repository)).toBe(expected);
});
