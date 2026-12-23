/**
 * Plain text for an HTML notice, such as the Rust toolchain's
 * `COPYRIGHT-library.html`, so that the list never carries markup into the
 * page. Keeps the text of headings, paragraphs and list items on lines of
 * their own, `<pre>` blocks as they are, and a link's target where its text
 * does not already say it; drops every tag, the `<head>`, scripts, styles and
 * comments; decodes entities. Not a general HTML parser: it reads the
 * well-formed documents a toolchain generates.
 */

/** Elements whose text is never shown. */
const HIDDEN = /<(head|script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/** Elements set apart from what is around them by a blank line. */
const PARAGRAPHS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl',
  'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul',
]);

/** Elements that start a line of their own. */
const LINES = new Set([
  'caption', 'dd', 'dt', 'figcaption', 'li', 'summary', 'tbody', 'tfoot',
  'thead', 'tr',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  copy: '©',
  gt: '>',
  hellip: '…',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  nbsp: '\u00a0',
  ndash: '–',
  quot: '"',
  rdquo: '”',
  reg: '®',
  rsquo: '’',
  trade: '™',
};

const ENTITY = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g;

/** Decodes numeric entities and the common named ones; others stay as written. */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (entity, decimal, hex, name) => {
    if (name !== undefined) {
      return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : entity;
    }
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : entity;
  });
}

/** A tag, a comment, or the text between them. */
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[!?][^>]*>|<\/?([a-zA-Z][a-zA-Z0-9]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>|[^<]+|</g;

const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/** An open `<a>`: its target, and where its text starts in the output. */
interface OpenLink {
  href: string | undefined;
  start: number;
}

export function htmlToText(html: string): string {
  let out = '';
  /** Line breaks owed before the next text: 0, 1 or 2. */
  let breaks = 0;
  let space = false;
  let preDepth = 0;
  /** Set right after `<pre>`, whose first newline is not content. */
  let preStart = false;
  const lists: { ordered: boolean; count: number }[] = [];
  const links: OpenLink[] = [];

  const lineBreak = (count: 1 | 2) => {
    breaks = Math.max(breaks, count);
    space = false;
  };
  const write = (text: string) => {
    if (text === '') {
      return;
    }
    if (out !== '' && breaks > 0) {
      out += '\n'.repeat(breaks);
    } else if (space && out !== '' && !out.endsWith('\n')) {
      out += ' ';
    }
    breaks = 0;
    space = false;
    out += text;
  };

  for (const match of html.replace(HIDDEN, '').matchAll(TOKEN)) {
    const [token, tagName, attributes] = match;
    if (tagName === undefined) {
      if (token.startsWith('<') && token.length > 1) {
        // A comment, a doctype or a processing instruction.
        continue;
      }
      const text = decodeEntities(token);
      if (preDepth > 0) {
        write(preStart ? text.replace(/^\r?\n/, '') : text);
        preStart = false;
        continue;
      }
      const words = text.split(/[ \t\n\r\f]+/);
      if (words[0] === '') {
        space = true;
      }
      const joined = words.filter((word) => word !== '').join(' ');
      write(joined);
      if (joined !== '' && /[ \t\n\r\f]$/.test(text)) {
        space = true;
      }
      continue;
    }

    const name = tagName.toLowerCase();
    const closing = token.startsWith('</');
    if (name === 'br') {
      if (breaks === 0 && out !== '') {
        out += '\n';
      }
      space = false;
      continue;
    }
    if (name === 'a') {
      if (!closing) {
        const found = HREF.exec(attributes ?? '');
        const href = found ? decodeEntities(found[1] ?? found[2] ?? found[3]) : undefined;
        links.push({ href, start: out.length });
        continue;
      }
      const link = links.pop();
      if (link?.href === undefined || !shownTarget(link.href)) {
        continue;
      }
      const shown = out.slice(link.start);
      if (shown.trim() === '') {
        write(link.href);
      } else if (!shown.includes(link.href)) {
        out += ` (${link.href})`;
      }
      continue;
    }
    if (name === 'pre') {
      preDepth += closing ? -1 : 1;
      preDepth = Math.max(preDepth, 0);
      preStart = !closing;
    }
    const isList = name === 'ul' || name === 'ol';
    /** A list inside a list item takes no blank line around it. */
    const nested = isList && lists.length > (closing ? 1 : 0);
    if (isList) {
      if (closing) {
        lists.pop();
      } else {
        lists.push({ ordered: name === 'ol', count: 0 });
      }
    }
    if (PARAGRAPHS.has(name)) {
      lineBreak(nested ? 1 : 2);
    } else if (LINES.has(name)) {
      lineBreak(1);
    }
    if (name === 'li' && !closing) {
      const list = lists.at(-1);
      const marker = list?.ordered ? `${(list.count += 1)}.` : '-';
      write(`${'  '.repeat(Math.max(lists.length - 1, 0))}${marker}`);
      space = true;
    }
  }

  return out
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

/** Whether a link's target tells the reader something: not an in-page anchor. */
function shownTarget(href: string): boolean {
  return /^(?:https?:|mailto:)/i.test(href);
}
