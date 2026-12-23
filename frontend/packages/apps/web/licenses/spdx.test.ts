import { expect, it } from 'vitest';
import { isAllowed } from './spdx';

it.each([
  ['MIT', true],
  ['BUSL-1.1', false],
  ['MIT OR BUSL-1.1', true],
  ['BUSL-1.1 OR MIT', true],
  ['MIT AND BUSL-1.1', false],
  ['MIT AND ISC', true],
  // AND binds tighter than OR.
  ['MIT OR ISC AND BUSL-1.1', true],
  ['(MIT OR ISC) AND BUSL-1.1', false],
  ['Apache-2.0 WITH LLVM-exception', true],
  ['MIT WITH LLVM-exception', false],
  ['(MIT', false],
  ['MIT ISC', false],
  ['SEE LICENSE IN LICENSE', false],
  ['', false],
])('isAllowed(%j) is %s', (expression, expected) => {
  expect(
    isAllowed(expression, ['MIT', 'ISC', 'Apache-2.0 WITH LLVM-exception']),
  ).toBe(expected);
});
