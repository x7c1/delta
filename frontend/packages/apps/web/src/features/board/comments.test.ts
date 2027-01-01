import { describe, expect, it } from 'vitest';
import { ApiError } from '@delta/api-client';
import { refusalText } from './comments';

describe('refusalText', () => {
  it.each([
    ['node', 'node'],
    ['edge', 'arrow'],
    ['lane', 'lane'],
    ['group', 'group'],
  ] as const)('says a removed %s is gone, whether starting a discussion or replying', (kind, name) => {
    const said = `This ${name} is no longer on the board, so your comment was not sent.`;
    const item = { kind, id: 'x' };
    const starting = new ApiError(422, `no ${kind} has id "x"`, 'comment_refused', `unknown_${kind}`);
    expect(refusalText(starting, item)).toBe(said);
    expect(refusalText(new ApiError(404, 'no discussion t-1', 'discussion_not_found'), item)).toBe(said);
  });

  it('gives the reason of any other refusal', () => {
    const item = { kind: 'lane', id: 'x' } as const;
    const long = new ApiError(422, 'the comment is too long', 'comment_refused', 'body_too_long');
    expect(refusalText(long, item)).toBe('the comment is too long');
    expect(refusalText(new Error('Failed to fetch'), item)).toBe('Failed to fetch');
  });
});
