import { describe, expect, it } from 'vitest';
import { decodeEntities, htmlToText } from './htmlToText';

describe('decodeEntities', () => {
  it('decodes named, decimal and hexadecimal entities', () => {
    expect(decodeEntities('&lt;a&gt; &amp; &quot;b&quot; &#34;c&#39; &#x263A;&nbsp;')).toBe(
      '<a> & "b" "c\' ☺\u00a0',
    );
  });

  it('leaves unknown and invalid entities as written', () => {
    expect(decodeEntities('&bogus; &#0; &#xD800; & alone')).toBe(
      '&bogus; &#0; &#xD800; & alone',
    );
  });
});

describe('htmlToText', () => {
  it('drops tags, the head, scripts, styles and comments', () => {
    const text = htmlToText(`<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Title</title>
<style>body { color: red; }</style></head>
<body><!-- a comment --><script>alert("x")</script>
<p>Some <b>bold</b> and <code>code</code>.</p>
<script type="module">document.write('<p>no</p>')</script>
</body></html>`);
    expect(text).toBe('Some bold and code.');
  });

  it('decodes entities in the text', () => {
    expect(htmlToText('<p>&#34;AS IS&#34; &lt;year&gt; &amp; Don&#39;t</p>')).toBe(
      '"AS IS" <year> & Don\'t',
    );
  });

  it('puts headings and paragraphs apart and list items on lines', () => {
    const text = htmlToText(`<h1>Copyright notices</h1>
<h2>Contents</h2>
<ul>
    <li>Short
      version</li>
    <li>Longer version</li>
</ul>
<ol><li>First</li><li>Second<ul><li>Nested</li></ul></li></ol>
<p>One
   paragraph.</p><p>Another.<br>Next line.</p>
<details><summary><code>LICENSE-MIT</code></summary><pre>MIT</pre></details>`);
    expect(text).toBe(
      [
        'Copyright notices',
        '',
        'Contents',
        '',
        '- Short version',
        '- Longer version',
        '',
        '1. First',
        '2. Second',
        '  - Nested',
        '',
        'One paragraph.',
        '',
        'Another.',
        'Next line.',
        '',
        'LICENSE-MIT',
        '',
        'MIT',
      ].join('\n'),
    );
  });

  it('keeps preformatted text as it is', () => {
    const text = htmlToText(`<p>Text:</p>
                <pre>
   1. Definitions.

      &#34;License&#34; shall mean
</pre>`);
    expect(text).toBe(
      'Text:\n\n   1. Definitions.\n\n      "License" shall mean',
    );
  });

  it('keeps a link target that its text does not give', () => {
    const text = htmlToText(
      '<p>Under the <a href="http://www.apache.org/licenses/LICENSE-2.0">Apache License</a>, ' +
        'see <a href="https://thanks.rust-lang.org">https://thanks.rust-lang.org</a> ' +
        'or the <a href="#toc">contents</a>.</p>',
    );
    expect(text).toBe(
      'Under the Apache License (http://www.apache.org/licenses/LICENSE-2.0), ' +
        'see https://thanks.rust-lang.org or the contents.',
    );
  });

  it('gives no link target that is not a web or mail address', () => {
    expect(htmlToText('<a href="javascript:alert(1)">x</a>')).toBe('x');
  });

  it('leaves no tag in what it gives', () => {
    const text = htmlToText(
      '<div style="border:1px solid black"><p><b>License:</b> MIT</p>' +
        '<p>a &lt;b&gt; c</p><img src="x.png" alt="x"><hr/></div>',
    );
    expect(text).toBe('License: MIT\n\na <b> c');
    expect(htmlToText('<p>x</p><br/><span class="y">z</span>')).not.toMatch(
      /<\/?[a-z][^>]*>/i,
    );
  });
});
