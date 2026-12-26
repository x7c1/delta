import type { FailureReportRequest } from '@delta/wire-gen';
import type { FailureReport } from './failureReport';

/**
 * The most characters of each text a report carries. The server cuts to the
 * same lengths (`failure_reports.rs`), except that its limit on the details is
 * for all of them together, where `detail` is for each.
 */
export const MAX_LENGTHS = {
  message: 1_000,
  stack: 8_000,
  componentStack: 4_000,
  cause: 4_000,
  detail: 500,
} as const;

/** Stands in for the part of a message that may quote content. */
const WITHHELD = '(withheld: it may quote content)';

/** Ends a text that was cut, as the server marks one it cut. */
const CUT_MARK = '… (cut)';

/**
 * Engine messages that end in a value the code was handling, which may be
 * conversation text. In V8, `Cannot use 'in' operator to search for 'x' in
 * <text>` and `Cannot create property 'x' on string '<text>'`; in WebKit, the
 * engine of the installed app, `f is not a function. (In 'f()', 'f' is
 * "<text>")`. WebKit quotes only a string there, so only a quoted value is
 * withheld: an unquoted one, as in `'f' is undefined`, helps to find the cause.
 */
const ENDS_IN_A_VALUE =
  /^(Cannot use 'in' operator to search for .*? in |Cannot create property .*? on \w+ |[^]*? is not a function\. \(In '[^]*?' is (?="))[^]*$/;

/**
 * Engine messages that start with such a value: WebKit's `"<text>" is not a
 * constructor (evaluating 'new f()')` and `"<text>" cannot be parsed as a URL.`,
 * V8's `string "<text>" is not a function`.
 */
const STARTS_WITH_A_VALUE =
  /^(?:string )?"[^]*"(?= is not a (?:function|constructor)\b| cannot be parsed as a URL)/;

/**
 * `report` as it is sent to the server's log.
 *
 * The log holds no content ("Log hygiene" in `docs/guides/security.md`), so a
 * thrown value that is not an `Error` goes as its type, and a message that
 * quotes what the code was handling goes without the quote.
 */
export function failureReportBody(
  { level, operation, error, details = {} }: FailureReport,
  pageBuild: string,
): FailureReportRequest {
  const { componentStack, ...facts } = details;
  return {
    level,
    operation,
    message: cut(`${error.name}: ${safeMessage(error)}`, MAX_LENGTHS.message),
    stack: cut(framesOf(error), MAX_LENGTHS.stack) || null,
    component_stack:
      typeof componentStack === 'string'
        ? cut(componentStack.trim(), MAX_LENGTHS.componentStack)
        : null,
    cause: 'cause' in error ? cut(describeCause(error.cause), MAX_LENGTHS.cause) : null,
    details: Object.fromEntries(
      Object.entries(facts).map(([name, value]) => [
        name,
        typeof value === 'string' ? cut(value, MAX_LENGTHS.detail) : value,
      ]),
    ),
    page_build: pageBuild,
    count: 1,
  };
}

/**
 * `text` in at most `max` characters. Half of a surrogate pair, as a cut can
 * leave, is replaced: the server refuses JSON that has one, and the report
 * would be lost.
 */
function cut(text: string, max: number): string {
  const kept =
    text.length > max ? text.slice(0, max - CUT_MARK.length) + CUT_MARK : text;
  return kept.replace(/\p{Surrogate}/gu, '\ufffd');
}

function describeCause(cause: unknown): string {
  return cause instanceof Error
    ? `${cause.name}: ${safeMessage(cause)}\n${framesOf(cause)}`.trimEnd()
    : `not an Error: ${typeName(cause)}`;
}

/** What kind of value was thrown, without anything of the value itself. */
function typeName(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return value === null ? 'null' : typeof value;
  }
  const { constructor } = value;
  return typeof constructor === 'function' && constructor.name !== ''
    ? constructor.name
    : 'object';
}

/** The message of `error`, without what it may quote. */
function safeMessage(error: Error): string {
  // A `JSON.parse` that fails quotes the text it failed on.
  if (error instanceof SyntaxError || error.name === 'SyntaxError') {
    return WITHHELD;
  }
  return String(error.message)
    .replace(ENDS_IN_A_VALUE, `$1${WITHHELD}`)
    .replace(STARTS_WITH_A_VALUE, WITHHELD);
}

/**
 * The frames of `error`'s stack. V8 starts a stack with the error's name and
 * message, which are sent on their own and may quote content; the other
 * engines have the frames alone.
 */
function framesOf({ message, stack }: Error): string {
  if (typeof stack !== 'string') {
    return '';
  }
  const at = message === '' ? -1 : stack.indexOf(message);
  if (at >= 0 && /^[\w$.]+: $/.test(stack.slice(0, at))) {
    return stack.slice(at + message.length).trimStart();
  }
  // A header that does not have the message, as when it was changed since.
  const firstFrame = /^\s+at /m.exec(stack);
  return (firstFrame === null ? stack : stack.slice(firstFrame.index)).trim();
}
