import { describe, expect, it } from 'vitest';
import type { FailureReport } from './failureReport';
import { failureReportBody, MAX_LENGTHS } from './failureReportBody';

function bodyOf(error: Error, details?: FailureReport['details']) {
  return failureReportBody(
    { level: 'error', operation: 'board.edit', error, details },
    'v1.0.0',
  );
}

/** What `run` throws. */
function thrownBy(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('nothing was thrown');
}

describe('failureReportBody', () => {
  it('carries the message, the frames, the cause, the details and the build', () => {
    const body = bodyOf(new TypeError('refused', { cause: new Error('offline') }), {
      path: 'a.board.json',
      componentStack: '\n    at Board',
    });

    expect(body).toMatchObject({
      level: 'error',
      operation: 'board.edit',
      message: 'TypeError: refused',
      component_stack: 'at Board',
      details: { path: 'a.board.json' },
      page_build: 'v1.0.0',
      count: 1,
    });
    expect(body.stack).toMatch(/^at .*failureReportBody\.test/);
    expect(body.cause).toMatch(/^Error: offline\nat /);
  });

  it('sends nothing of the text a JSON parse failed on', () => {
    const error = thrownBy(() => JSON.parse('secret\n  at prompt {'));
    // The premise: the engine quotes it.
    expect(error.message).toContain('secret');

    for (const body of [bodyOf(error), bodyOf(new Error('wrapped', { cause: error }))]) {
      const sent = JSON.stringify(body);
      expect(sent).toContain('SyntaxError');
      expect(sent).toContain('JSON.parse');
      expect(sent).not.toMatch(/secret|prompt/);
    }
  });

  it.each([
    () => 'x' in ('a secret prompt' as unknown as object),
    () => {
      ('a secret prompt' as unknown as Record<string, number>).x = 1;
    },
  ])('sends nothing of a value an engine message ends in', (run) => {
    const error = thrownBy(run);
    expect(error.message).toContain('secret');

    expect(JSON.stringify(bodyOf(error))).not.toContain('secret');
  });

  it.each([
    [
      `S is not a function. (In 'S()', 'S' is "a secret "prompt"")`,
      `S is not a function. (In 'S()', 'S' is (withheld: it may quote content)`,
    ],
    [
      `"a secret "prompt"" is not a constructor (evaluating 'new S()')`,
      `(withheld: it may quote content) is not a constructor (evaluating 'new S()')`,
    ],
    [
      `"a secret "prompt"" is not a function (near '...o.p...')`,
      `(withheld: it may quote content) is not a function (near '...o.p...')`,
    ],
    [
      `"a secret prompt" cannot be parsed as a URL.`,
      `(withheld: it may quote content) cannot be parsed as a URL.`,
    ],
    // These quote code, not a value.
    ...[
      `o.p is not a function. (In 'o.p(1)', 'o.p' is undefined)`,
      `null is not an object (evaluating 'o[S]')`,
    ].map((message) => [message, message]),
  ])('sends nothing of a value a WebKit message quotes: %s', (message, sent) => {
    expect(bodyOf(new TypeError(message)).message).toBe(`TypeError: ${sent}`);
  });

  it.each([
    ['a secret prompt', 'string'],
    [{ text: 'a secret prompt' }, 'Object'],
    [undefined, 'undefined'],
    [null, 'null'],
  ])('sends the type of a thrown value that is not an Error, not the value: %j', (cause, type) => {
    const body = bodyOf(new Error('wrapper', { cause }));

    expect(body.cause).toBe(`not an Error: ${type}`);
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('cuts every text', () => {
    const long = 'y'.repeat(20_000);
    const error = new Error(long, { cause: new Error(long) });
    error.stack = `Error: ${long}\n    at ${long}`;
    const body = bodyOf(error, { path: long, componentStack: long });

    expect(body.message).toHaveLength(MAX_LENGTHS.message);
    expect(body.stack).toHaveLength(MAX_LENGTHS.stack);
    expect(body.component_stack).toHaveLength(MAX_LENGTHS.componentStack);
    expect(body.cause).toHaveLength(MAX_LENGTHS.cause);
    expect(body.details.path).toHaveLength(MAX_LENGTHS.detail);
    expect(body.message).toMatch(/y… \(cut\)$/);
  });

  it('leaves no half of a surrogate pair, which the server would refuse', () => {
    // One of the two has a cut in the middle of a pair.
    for (const start of ['', 'y']) {
      const { message } = bodyOf(new Error(start + '😀'.repeat(1_000)));
      expect(message).toMatch(/… \(cut\)$/);
      expect(message).not.toMatch(/\p{Surrogate}/u);
    }
  });
});
