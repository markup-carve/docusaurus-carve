// Run after `docusaurus build example`: the carve fence on the home page must
// come out tokenized, which only happens when the grammar was registered.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const html = await readFile(new URL('../example/build/index.html', import.meta.url), 'utf8')
const block = html.match(/language-carve[\s\S]*?<\/pre>/)?.[0]
assert.ok(block, 'no carve code block on the example home page')
assert.match(block, /class="token title [^"]*important/, 'the carve fence was not highlighted')
console.log('e2e: carve fence highlighted')
assert.match(html, /id="published-engine-sample"/, 'the sample heading has no id')
assert.match(html, /<table>.*?<th[^>]*>Name<\/th>.*?<th[^>]*>Value<\/th>/, 'the sample table was not rendered')
assert.match(html, /The arrows → and ⇔ render, while &lt;=&gt; stays literal\./, 'smart arrows or literal text changed')
console.log('e2e: heading id, table, arrows and literal text rendered')

// htmlBlocks: the div and the figure arrive as HTML, the headings stay in the TOC.
const mixed = await readFile(new URL('../example/build/mixed/index.html', import.meta.url), 'utf8')
assert.match(mixed, /<div class="carve-html"><div class="carve-note">/, 'the div was not rendered as HTML')
assert.match(mixed, /<figcaption>A figure caption<\/figcaption>/, 'the figure lost its caption')
const toc = mixed.match(/table-of-contents[\s\S]*?<\/ul>/)?.[0] ?? ''
assert.match(toc, /Kept as Markdown/)
assert.match(toc, /Rendered as HTML/)
console.log('e2e: mixed page keeps its TOC and renders lossy blocks as HTML')

// The README configuration (default options, default MDX format) compiles
// autolinks, braces and math and keeps their text.
const plain = await readFile(new URL('../example/build/plain/links/index.html', import.meta.url), 'utf8')
assert.match(plain, /<p>See <a href="https:\/\/example\.com"[^>]*>https:\/\/example\.com<\/a> for more\.<\/p>/)
assert.match(plain, /<p>Mail <a href="mailto:hello@example\.com"[^>]*>hello@example\.com<\/a>\.<\/p>/)
assert.match(plain, /<p>Math \$\$e\^\{i\\pi\}\$\$\.<\/p>/)
assert.match(plain, /<p>A literal \{brace\} here\.<\/p>/)
assert.match(plain, /<p>Inline \$x\^\{2\}\$\.<\/p>/)
assert.match(plain, /<p>Compare a &lt; b and c &gt; d, and a literal &lt;b&gt; tag\.<\/p>/)
console.log('e2e: default MDX mirror compiles autolinks, braces and math')

const ordinary = await readFile(new URL('../example/build/ordinary/index.html', import.meta.url), 'utf8')
assert.match(ordinary, /<img[^>]*alt="An image outside the docs directory"[^>]*src="(?:data:image\/svg|\/assets\/images\/)/, 'the image outside the docs was not bundled')
console.log('e2e: ordinary page shows an image outside the docs directory')
