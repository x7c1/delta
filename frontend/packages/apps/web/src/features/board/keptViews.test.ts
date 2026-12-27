import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionId } from '@delta/model';
import {
  BOARD_VIEWS_STORAGE_KEY,
  forgetKeptViews,
  keepView,
  keptView,
  reloadKeptViews,
} from './keptViews';

const A = 'session-a' as SessionId;
const B = 'session-b' as SessionId;
const NOTHING = { viewport: null, comments: null, commentsHeight: null };
const VIEWPORT = { x: 10, y: -20, zoom: 0.5 };

beforeEach(forgetKeptViews);

describe('keptViews', () => {
  it('keeps each board’s view and open comments apart, across a reload', () => {
    keepView(A, 'a.board.json', { viewport: VIEWPORT });
    keepView(A, 'a.board.json', { comments: { kind: 'edge', id: 'e1' } });
    keepView(A, 'a.board.json', { commentsHeight: 240 });
    keepView(B, 'a.board.json', { comments: { kind: 'group', id: 'g1' } });
    reloadKeptViews();

    expect(keptView(A, 'a.board.json')).toEqual({
      viewport: VIEWPORT,
      comments: { kind: 'edge', id: 'e1' },
      commentsHeight: 240,
    });
    expect(keptView(B, 'a.board.json')).toEqual({
      ...NOTHING,
      comments: { kind: 'group', id: 'g1' },
    });
    expect(keptView(A, 'b.board.json')).toEqual(NOTHING);
  });

  it('writes the last change when the page goes away before the write', () => {
    keepView(A, 'a.board.json', { viewport: VIEWPORT });
    expect(window.localStorage.getItem(BOARD_VIEWS_STORAGE_KEY)).toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    expect(window.localStorage.getItem(BOARD_VIEWS_STORAGE_KEY)).toContain('"zoom":0.5');
  });

  it('reads malformed storage as nothing kept', () => {
    const key = `${A}\u0000a.board.json`;
    for (const stored of [
      '{',
      '{}',
      JSON.stringify([[key, { viewport: { x: 0, y: 0, zoom: 0 }, comments: { kind: 'x', id: 'n' }, commentsHeight: '9' }]]),
    ]) {
      forgetKeptViews();
      window.localStorage.setItem(BOARD_VIEWS_STORAGE_KEY, stored);
      expect(keptView(A, 'a.board.json')).toEqual(NOTHING);
    }
  });
});
