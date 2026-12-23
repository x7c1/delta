import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPlaceholder } from './placeholders';

const APACHE_APPENDIX = `END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

   Copyright [yyyy] [name of copyright owner]

   See the License for the specific language governing permissions and
   limitations under the License.
`;

describe('findPlaceholder', () => {
  it.each([
    'Copyright (c) <year> <copyright holders>',
    'Copyright (c) <year> <owner>.',
    'Copyright [yyyy] [name of copyright owner]',
    'Copyright {yyyy} {name of copyright owner}',
    'Copyright (c) [year] [fullname]',
  ])('finds the unfilled notice %s', (notice) => {
    expect(findPlaceholder(notice)).toBeDefined();
  });

  it('accepts a filled notice with an address in angle brackets', () => {
    expect(
      findPlaceholder('Copyright (c) 2019 Ahmed Masud <ahmed.masud@saf.ai>'),
    ).toBeUndefined();
  });

  it('accepts the appendix of the GPL text', () => {
    const gpl = readFileSync(
      join(import.meta.dirname, '../../../../../LICENSE'),
      'utf8',
    );
    expect(gpl).toContain('<year>');
    expect(findPlaceholder(gpl)).toBeUndefined();
  });

  it('accepts the appendix of the Apache-2.0 text', () => {
    expect(findPlaceholder(APACHE_APPENDIX)).toBeUndefined();
  });

  it('still finds a placeholder in a licence after the appendix', () => {
    expect(
      findPlaceholder(`${APACHE_APPENDIX}\nCopyright (c) <year> <owner>`),
    ).toBe('<year>');
  });
});
