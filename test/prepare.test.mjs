import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import fs from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { smartQuotes, withExtensions } from '@markup-carve/carve/extensions'
import { convertCarve, formatWarning, prepareDocs } from '../src/index.mjs'
import { markdownRegistry } from '../src/prepare.mjs'

const { parseMarkdownFile, DEFAULT_PARSE_FRONT_MATTER } = createRequire(import.meta.url)('@docusaurus/utils')
const { compile } = await import('@mdx-js/mdx')
const { default: remarkGfm } = await import('remark-gfm')

/** What Docusaurus reads from a mirror page, and the module MDX compiles its body to. */
async function hostRead(markdown) {
  const page = await parseMarkdownFile({ filePath: '/docs/page.md', fileContent: markdown, parseFrontMatter: DEFAULT_PARSE_FRONT_MATTER })
  return { ...page, compiled: String(await compile(page.content, { remarkPlugins: [remarkGfm] })) }
}


test('converts Carve semantics to Docusaurus-readable Markdown', async () => {
  const markdown = await convertCarve('---\ntitle: Test\n---\n\n# Hello\n\nA *strong* and /careful/ page.\n')
  assert.match(markdown, /^---\ntitle: Test\n---/)
  assert.match(markdown, /# Hello/)
  assert.match(markdown, /\*\*strong\*\*/)
  assert.match(markdown, /\*careful\*/)
})

test('writes the frontmatter once, on every render path', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-frontmatter-'))
  const sourcePath = path.join(root, 'page.crv')
  const source = '---\ntitle: Test\n---\n\n# Hello\n'
  for (const options of [{}, { sourcePath }, { htmlBlocks: true }, { sourcePath, includes: false }]) {
    assert.equal(await convertCarve(source, options), '---\ntitle: Test\n---\n\n# Hello\n', JSON.stringify(options))
  }
})

test('writes empty frontmatter as an empty mapping', async () => {
  assert.equal(await convertCarve('---\n---\n\n# Hello\n'), '---\n{}\n---\n\n# Hello\n')
  assert.equal(await convertCarve('---\n# a comment\n---\n\n# Hello\n'), '---\n{}\n---\n\n# Hello\n')
})

test('refuses frontmatter that is not a mapping', async () => {
  for (const source of ['---\n- a\n- b\n---\n\n# Hello\n', '---\nnull\n---\n\n# Hello\n', '--- json\nnull\n---\n\n# Hello\n']) {
    await assert.rejects(() => convertCarve(source, { sourcePath: '/docs/page.crv', includes: false }), /Frontmatter in \/docs\/page\.crv must be a mapping/, source)
  }
})

test('mirrors ordinary docs and replaces .crv with .md', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-'))
  const input = path.join(root, 'docs')
  const output = path.join(root, 'generated')
  await mkdir(path.join(input, 'guide'), { recursive: true })
  await writeFile(path.join(input, 'guide', 'intro.crv'), '# Intro\n')
  await writeFile(path.join(input, 'keep.md'), '# Keep\n')
  const result = await prepareDocs(input, output)
  assert.equal(result.converted, 1)
  assert.match(await readFile(path.join(output, 'guide', 'intro.md'), 'utf8'), /# Intro/)
  assert.equal(await readFile(path.join(output, 'keep.md'), 'utf8'), '# Keep\n')
})

test('refuses ambiguous same-stem Carve and Markdown docs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-'))
  const input = path.join(root, 'docs')
  await mkdir(input)
  await writeFile(path.join(input, 'same.crv'), '# Carve\n')
  await writeFile(path.join(input, 'same.md'), '# Markdown\n')
  await assert.rejects(() => prepareDocs(input, path.join(root, 'out')), /map to the same/)
})

test('expands includes from the source tree before writing the mirror', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-include-'))
  const input = path.join(root, 'docs')
  const output = path.join(root, 'generated')
  await mkdir(path.join(input, 'guide'), { recursive: true })
  await writeFile(path.join(input, 'shared.crv'), 'Included text.\n')
  await writeFile(path.join(input, 'guide', 'intro.crv'), '{{ ../shared.crv }}\n')
  await prepareDocs(input, output)
  assert.match(await readFile(path.join(output, 'guide', 'intro.md'), 'utf8'), /Included text\./)
})

test('refuses a relative include root instead of rooting it at the cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-relroot-'))
  const input = path.join(root, 'docs')
  const output = path.join(root, 'generated')
  await mkdir(input, { recursive: true })
  await writeFile(path.join(input, 'intro.crv'), '{{ shared.crv }}\n')
  await assert.rejects(() => prepareDocs(input, output, { includeRoot: '..' }), /absolute path/)
})

test('includes only the named region of a file', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-region-'))
  const input = path.join(root, 'docs')
  await mkdir(input, { recursive: true })
  await writeFile(path.join(input, 'shared.crv'), 'Before.\n\n%% #region intro\nInside the region.\n%% #endregion\n\nAfter.\n')
  await writeFile(path.join(input, 'example.ts'), 'import x from "y"\n// #region demo\nconst a = 1\n// #endregion\n')
  await writeFile(path.join(input, 'page.crv'), '{{ shared.crv @region:intro }}\n\n{{ example.ts @region:demo @code:ts }}\n')
  const result = await prepareDocs(input, path.join(root, 'generated'))
  const markdown = await readFile(path.join(root, 'generated', 'page.md'), 'utf8')
  assert.match(markdown, /Inside the region\./)
  assert.doesNotMatch(markdown, /Before\.|After\.|import x/)
  assert.match(markdown, /```ts\nconst a = 1\n```/)
  assert.deepEqual(result.warnings, [])
})

test('reports what the Markdown export lost, with its position', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-loss-'))
  const input = path.join(root, 'docs')
  await mkdir(input, { recursive: true })
  await writeFile(path.join(input, 'shared.crv'), 'Text.\n\n[x](javascript:y)\n')
  await writeFile(path.join(input, 'page.crv'), 'Top [a](javascript:b).\n\n{{ shared.crv }}\n')
  const result = await prepareDocs(input, path.join(root, 'generated'))
  // shared.crv is a page of its own as well, so its loss is reported twice.
  assert.deepEqual(result.warnings.map((warning) => formatWarning(warning, input)).sort(), [
    'Blanked a denied destination scheme [destination-denied] (page.crv, line 1, column 5)',
    'Blanked a denied destination scheme [destination-denied] (shared.crv, line 3, column 1)',
    'Blanked a denied destination scheme [destination-denied] (shared.crv, line 3, column 1)',
  ])
})

test('reports losses on the path without includes too', async () => {
  const warnings = []
  await convertCarve('[x](javascript:y)\n', { onWarnings: (items) => warnings.push(...items) })
  assert.deepEqual(warnings.map((warning) => warning.rule), ['destination-denied'])
})

test('lints during prepare only when asked, and reports an include failure once', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-lint-'))
  const input = path.join(root, 'docs')
  await mkdir(input, { recursive: true })
  await writeFile(path.join(input, 'shared.crv'), 'Bad [l](#zzz).\n')
  await writeFile(path.join(input, 'page.crv'), 'See [x](#nope).\n\n{{ shared.crv }}\n\n{{ missing.crv }}\n')
  const quiet = await prepareDocs(input, path.join(root, 'quiet'))
  // C2-N-061: a missing file is include-not-found at parse, include-unresolved only as a render loss.
  assert.deepEqual(quiet.warnings.map((warning) => warning.rule), ['include-not-found'])
  const linted = await prepareDocs(input, path.join(root, 'linted'), { lint: true })
  assert.deepEqual(linted.warnings.map((warning) => formatWarning(warning, input)).sort(), [
    // C2-N-061: the 0.2 parse diagnostic of a missing include.
    'Include "missing.crv" was not expanded: the file does not exist. [include-not-found] (page.crv, line 5, column 1)',
    'Link to "#nope" matches no id in this document, so the link goes nowhere. [broken-fragment-link] (page.crv, line 1, column 5)',
    'Link to "#zzz" matches no id in this document, so the link goes nowhere. [broken-fragment-link] (shared.crv, line 1, column 5)',
    'Link to "#zzz" matches no id in this document, so the link goes nowhere. [broken-fragment-link] (shared.crv, line 1, column 5)',
  ])
})

test('counts warning columns in characters, as the engine does', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-columns-'))
  await writeFile(path.join(root, 'bom.crv'), '\uFEFF🦊 [go](#missing)\n')
  const at = async (source) => {
    const warnings = []
    await convertCarve(source, { lint: true, sourcePath: path.join(root, 'page.crv'), onWarnings: (items) => warnings.push(...items) })
    return warnings.map(({ line, column }) => [line, column])
  }
  assert.deepEqual(await at('Hé\r\n\r\n🦊 [go](#missing)\r\n'), [[3, 3]])
  assert.deepEqual(await at('\uFEFF🦊 [go](#missing)\n'), [[1, 3]])
  assert.deepEqual(await at('a\rb [go](#missing)\n'), [[1, 5]])
  assert.deepEqual(await at('{{ bom.crv }}\n'), [[1, 3]])
  await writeFile(path.join(root, 'section.crv'), '\uFEFF= A\n\n[x](javascript:x)\n')
  for (const include of ['section.crv', 'section.crv#A']) assert.deepEqual(await at(`{{ ${include} }}\n`), [[3, 1]], include)
})

test('htmlBlocks is off by default', async () => {
  const markdown = await convertCarve('{.note}\n:::\nInside.\n:::\n')
  assert.equal(markdown, 'Inside.\n')
})

test('htmlBlocks keeps what Markdown can carry and renders the rest as HTML', async () => {
  const source = '---\ntitle: Mixed\n---\n\n# Title\n\nA *strong* paragraph.\n\n{.note}\n:::\nInside a div.\n:::\n\n![Alt](https://example.com/a.png)\n^ A caption\n'
  const markdown = await convertCarve(source, { htmlBlocks: true })
  assert.equal(markdown, [
    '---\ntitle: Mixed\n---\n',
    '# Title\n',
    'A **strong** paragraph.\n',
    '<div className="carve-html" dangerouslySetInnerHTML={{ __html: "<div class=\\"note\\">\\n  <p>Inside a div.</p>\\n</div>" }} />\n',
    '<div className="carve-html" dangerouslySetInnerHTML={{ __html: "<figure>\\n  <img src=\\"https://example.com/a.png\\" alt=\\"Alt\\">\\n  <figcaption>A caption</figcaption>\\n</figure>" }} />\n',
  ].join('\n'))
})

test('htmlBlocks writes one-line raw HTML for the CommonMark format', async () => {
  const markdown = await convertCarve('{.note}\n:::\nA\n\n```\nx\n\ny\n```\n:::\n', { htmlBlocks: true, markdownFormat: 'md' })
  const [line, ...rest] = markdown.trimEnd().split('\n')
  assert.deepEqual(rest, [])
  assert.match(line, /^<div class="carve-html"><div class="note">&#10;/)
  assert.match(line, /x&#10;&#10;y/)
})

test('htmlBlocks keeps a block with a footnote reference as Markdown, and says so', async () => {
  const warnings = []
  const markdown = await convertCarve('{.note}\n:::\nIn a div[^1].\n:::\n\n[^1]: The note.\n', {
    htmlBlocks: true,
    onWarnings: (items) => warnings.push(...items),
  })
  assert.equal(markdown, 'In a div[^1].\n\n[^1]: The note.\n')
  // C2-A-148: a block that took an attribute line starts at that line. The 0.2 Markdown
  // writer reports a flattened container once, its attributes included.
  assert.deepEqual(warnings.map((warning) => [warning.rule, warning.line]), [['html-block-footnote', 1], ['markdown-container-flattened', 1]])
})

test('htmlBlocks keeps a block with a site-relative link or image as Markdown', async () => {
  const warnings = []
  const markdown = await convertCarve(
    '{.a}\n:::\nSee [other](other.md).\n:::\n\n{.b}\n:::\n![Logo](./logo.png)\n:::\n\n{.c}\n:::\nSee [site](https://example.com) and [top](#top).\n:::\n',
    { htmlBlocks: true, onWarnings: (items) => warnings.push(...items) },
  )
  assert.match(markdown, /^See \[other\]\(other\.md\)\.\n\n!\[Logo\]\(\.\/logo\.png\)\n\n<div className="carve-html"/)
  // C2-A-148: each block starts at its attribute line. The 0.2 Markdown writer reports a
  // flattened container once, its attributes included.
  assert.deepEqual(warnings.map((warning) => [warning.rule, warning.line]), [
    ['html-block-relative-link', 1],
    ['html-block-relative-link', 6],
    ['markdown-container-flattened', 1],
    ['markdown-container-flattened', 6],
  ])
})

test('htmlBlocks applies to included content and still reports losses', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-mixed-'))
  const input = path.join(root, 'docs')
  await mkdir(input, { recursive: true })
  await writeFile(path.join(input, '_part.crv'), '{.note}\n:::\nShared [x](javascript:y).\n:::\n')
  await writeFile(path.join(input, 'page.crv'), '# Page\n\n{{ _part.crv }}\n')
  const result = await prepareDocs(input, path.join(root, 'generated'), { htmlBlocks: true })
  const markdown = await readFile(path.join(root, 'generated', 'page.md'), 'utf8')
  assert.match(markdown, /^# Page\n\n<div className="carve-html" dangerouslySetInnerHTML=\{\{ __html: "<div class=\\"note\\">/)
  const own = result.warnings.filter((warning) => warning.file === path.join(input, '_part.crv') && warning.rule === 'destination-denied')
  assert.equal(own.length, 2, 'the included block and the partial itself each report the blanked link')
})

test('warns when frontmatter runs to the end of the file', async () => {
  const warnings = []
  const markdown = await convertCarve('---\ntitle: x\n\n# Lost\n', { onWarnings: (items) => warnings.push(...items) })
  assert.equal((await hostRead(markdown)).content, '')
  // C2-B-163: the 0.2 engine reports unclosed frontmatter itself.
  assert.deepEqual(warnings.map((warning) => [warning.rule, warning.line]), [['unclosed-frontmatter', 1]])
})

test('takes page frontmatter only from line 1, not from a later typed block', async () => {
  assert.equal(await convertCarve('x\n\n{#m}\n---yaml\nauthor: Ada\n---\n'), 'x\n')
  assert.match(await convertCarve('---\ntitle: T\n---\n\nx\n\n---yaml\nauthor: Ada\n---\n'), /^---\ntitle: T\n---\n\nx\n$/)
  assert.match(await convertCarve('{#m}\n---yaml\ntitle: T\n---\n\nx\n'), /^---\ntitle: T\n---\n/)
})

test('closed frontmatter draws no warning', async () => {
  for (const source of ['---\ntitle: x\n---\n\n# H\n', '---\ntitle: x\n---', '---\r\ntitle: x\r\n---  \r\nbody\r\n', '---\n---\n']) {
    const warnings = []
    await convertCarve(source, { onWarnings: (items) => warnings.push(...items) })
    assert.deepEqual(warnings, [], JSON.stringify(source))
  }
})

test('lint skips hints unless asked', async () => {
  const rules = async (lint) => {
    const warnings = []
    await convertCarve('# A\n\na /* x */ b\n', { lint, onWarnings: (items) => warnings.push(...items) })
    return warnings.map((warning) => warning.rule)
  }
  assert.deepEqual(await rules(true), [])
  assert.deepEqual(await rules({ hints: true }), ['comment-shaped-emphasis'])
})

test('lint runs the opt-in rules it is given', async () => {
  const rules = async (lint) => {
    const warnings = []
    await convertCarve('See [here](https://example.com).\n', { lint, onWarnings: (items) => warnings.push(...items) })
    return warnings.map((warning) => warning.rule)
  }
  assert.deepEqual(await rules(true), [])
  assert.deepEqual(await rules({ enabledRules: ['non-descriptive-link-text'] }), ['non-descriptive-link-text'])
})

test('lint takes a rules map that turns rules on and off', async () => {
  const rules = async (source, lint) => {
    const warnings = []
    await convertCarve(source, { lint, onWarnings: (items) => warnings.push(...items) })
    return warnings.map((warning) => warning.rule).sort()
  }
  const mixed = '= A\n\n## B\n\nSee [here](#nowhere).\n'
  const defaults = await rules(mixed, true)
  assert.ok(defaults.length > 0 && !defaults.includes('heading-marker-mixed'), JSON.stringify(defaults))
  // heading-marker-mixed is a hint that 0.2.3 turns off; turning it on reports it without `hints`.
  assert.deepEqual(await rules(mixed, { rules: { 'heading-marker-mixed': 'on' } }), [...defaults, 'heading-marker-mixed'].sort())
  const [first] = defaults
  assert.deepEqual(await rules(mixed, { rules: { [first]: 'off' } }), defaults.filter((rule) => rule !== first))
  // The old list still works and wins over the map.
  assert.deepEqual(await rules(mixed, { rules: { 'heading-marker-mixed': 'off' }, enabledRules: ['heading-marker-mixed'] }), [...defaults, 'heading-marker-mixed'].sort())
  await assert.rejects(rules(mixed, { rules: { 'heading-marker-mixed': true } }), /invalid rule heading-marker-mixed/)
  await assert.rejects(rules(mixed, { rules: { 'heading-marker-mixed': true }, enabledRules: ['heading-marker-mixed'] }), /invalid rule heading-marker-mixed/)
  await assert.rejects(rules(mixed, { rules: new Map([['broken-fragment-link', 'off']]) }), /lint\.rules must be a plain object/)
  await assert.rejects(rules(mixed, { rules: null }), /lint\.rules must be a plain object/)
  await assert.rejects(rules(mixed, { rules: { 'heading-marker-mixed': undefined }, enabledRules: ['heading-marker-mixed'] }), /invalid rule heading-marker-mixed/)
  await assert.rejects(rules(mixed, { enabledRules: ['constructor'] }), /invalid rule constructor/)
})

test('the mdx mirror writes autolinks as links and escapes what MDX would parse', async () => {
  assert.equal(await convertCarve('See <https://example.com> and <hello@example.com>.\n'), 'See [https://example.com](https://example.com) and [hello@example.com](mailto:hello@example.com).\n')
  assert.equal(await convertCarve('A literal \\{brace\\} and \\<b> tag.\n'), 'A literal \\{brace} and \\<b> tag.\n')
  assert.equal(await convertCarve('Inline $`x^{2}`.\n'), 'Inline $x^\\{2}$.\n')
  assert.equal(await convertCarve('``` js\nx = {a: 1}\n```\n\nCode `{a}`.\n'), '```js\nx = {a: 1}\n```\n\nCode `{a}`.\n')
})

test('the mdx mirror escapes table cells, footnotes and htmlBlocks pages too', async () => {
  const markdown = await convertCarve('|= A |\n| {x} |\n\nN[^n].\n\n[^n]: See <https://example.com>.\n\n{.note}\n:::\nIn {a} div.\n:::\n', { htmlBlocks: true })
  assert.match(markdown, /\| \\\{x\} \|/)
  assert.match(markdown, /\[\^n\]: See \[https:\/\/example\.com\]\(https:\/\/example\.com\)\./)
  assert.match(markdown, /dangerouslySetInnerHTML=\{\{ __html: "<div class=\\"note\\">\\n  <p>In \{a\} div\.<\/p>/)
})

test('the md mirror keeps the CommonMark the writer wrote', async () => {
  assert.equal(await convertCarve('See <https://example.com> and \\{brace\\}.\n', { markdownFormat: 'md' }), 'See <https://example.com> and {brace}.\n')
})

test('the pinned engine exposes the Markdown writer', async () => {
  assert.ok(await markdownRegistry())
})

test('counts include diagnostics past the engine cap instead of dropping them', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-cap-'))
  const source = Array.from({ length: 103 }, (_, i) => `{{ missing${i}.crv }}`).join('\n\n') + '\n'
  let warnings = []
  await convertCarve(source, { sourcePath: path.join(root, 'page.crv'), onWarnings: (list) => { warnings = list } })
  assert.equal(warnings.filter((warning) => warning.rule === 'include-not-found').length, 100)
  assert.ok(warnings.some((warning) => warning.message === '3 more include diagnostics were not reported'))
})

test('counts export losses past the engine cap instead of dropping them', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-loss-cap-'))
  const run = async (source, options) => {
    const warnings = []
    await convertCarve(source, { sourcePath: path.join(root, 'page.crv'), ...options, onWarnings: (items) => warnings.push(...items) })
    return { rules: warnings.filter((warning) => warning.rule).length, counts: warnings.filter((warning) => !warning.rule).map((warning) => warning.message) }
  }
  const losses = (count) => '{.a}\nx\n\n'.repeat(count)
  const includes = (count) => '{{ missing.crv }}\n\n'.repeat(count)
  assert.deepEqual(await run(losses(100)), { rules: 100, counts: [] })
  assert.deepEqual(await run(losses(101)), { rules: 100, counts: ['1 more export loss was not reported'] })
  assert.deepEqual(await run(losses(5), { carveOptions: { maxLosses: 2 } }), { rules: 2, counts: ['3 more export losses were not reported'] })
  assert.deepEqual(await run(includes(103)), { rules: 100, counts: ['3 more include diagnostics were not reported'] })
  assert.deepEqual(await run(includes(103) + losses(4)), { rules: 100, counts: ['3 more include diagnostics were not reported', '4 more export losses were not reported'] })
  await writeFile(path.join(root, 'deep.crv'), '====== Deep\n')
  assert.deepEqual(await run('{{ deep.crv @shift:+1 }}\n\n' + losses(2), { carveOptions: { maxLosses: 1 } }), { rules: 2, counts: ['1 more export loss was not reported'] })
  assert.deepEqual(await run(includes(60) + losses(100), { carveOptions: { profile: 'minimal' } }), { rules: 160, counts: ['60 more export losses were not reported'] })
  assert.deepEqual(await run(losses(101) + includes(3)), { rules: 103, counts: ['1 more export loss was not reported'] })
})

test('a page that opens with a thematic break is not read as frontmatter', async () => {
  const source = '***\n\ndraft: true\n\n***\n\nHello\n'
  for (const options of [{}, { markdownFormat: 'md' }, { htmlBlocks: true }]) {
    const page = await hostRead(await convertCarve(source, options))
    assert.deepEqual(page.frontMatter, {}, JSON.stringify(options))
    assert.match(page.compiled, /draft: true/)
    assert.match(page.compiled, /Hello/)
  }
  const text = await hostRead(await convertCarve('\\-\\-\\-yaml\nb: 1\n'))
  assert.deepEqual(text.frontMatter, {})
  assert.match(text.compiled, /---yaml/)
})

test('the mdx mirror keeps addresses and URLs written as text from becoming links', async () => {
  const markdown = await convertCarve('Mail jane.doe@example.org, see https://example.com or www.example.com.\n\n[a@b.co](https://example.org)\n')
  assert.match(markdown, /^Mail jane\.doe<span \/>@example\.org, see https:<span \/>\/\/example\.com or www<span \/>\.example\.com\.\n/)
  const { compiled, excerpt } = await hostRead(markdown)
  assert.deepEqual(compiled.match(/href: "[^"]*"/g), ['href: "https://example.org"'])
  assert.equal(excerpt, 'Mail jane.doe@example.org, see https://example.com or www.example.com.')
  const international = await hostRead(await convertCarve('https://www.éxample.com www.àbc.net https://foo.org/www.中国.cn https://中国.cn\n'))
  assert.doesNotMatch(international.compiled, /href/)
})

test('a first heading with an address keeps a clean page title', async () => {
  const page = await hostRead(await convertCarve('= Write to jane@example.org\n'))
  assert.equal(page.frontMatter.title, 'Write to jane@example.org')
  const titled = await hostRead(await convertCarve('---\ntitle: Mine\n---\n\n= Write to jane@example.org\n'))
  assert.equal(titled.frontMatter.title, 'Mine')
  const marked = await hostRead(await convertCarve('= first_last@example.org *now* `<span />`\n'))
  assert.equal(marked.frontMatter.title, 'first_last@example.org now <span />')
  assert.deepEqual((await hostRead(await convertCarve('= `<span />`\n'))).frontMatter, {})
})

test('the mdx mirror closes hard breaks in table cells', async () => {
  const markdown = await convertCarve('|= A |\n| abc\\ |\n+ def |\n')
  assert.match(markdown, /\| abc<br \/> def \|/)
  await hostRead(markdown)
})

test('the mdx mirror keeps paragraphs that open with import or export', async () => {
  for (const source of ['import this is text\n', 'export const x = 1\n', 'Text.\n\nexport const x = 1\n']) {
    const { compiled } = await hostRead(await convertCarve(source))
    assert.match(compiled, /import this is text"|"export const x = 1"/, source)
  }
})

test('takes renderer-only carveOptions without htmlBlocks, and still refuses unknown ones', async () => {
  for (const rawHtml of [true, false]) {
    for (const htmlBlocks of [true, false]) assert.equal(await convertCarve('= Hi\n', { htmlBlocks, carveOptions: { rawHtml } }), '# Hi\n')
  }
  assert.equal(await convertCarve('= Hi\n', { carveOptions: { mode: 'static', allowLosses: [] } }), '# Hi\n')
  await assert.rejects(() => convertCarve('= Hi\n', { carveOptions: { allowRawHtml: true } }), /allowRawHtml/)
})

test('writes with the registered extensions', async () => {
  const { extensions } = withExtensions(smartQuotes({ openDoubleQuote: '«', closeDoubleQuote: '»' }))
  assert.equal(await convertCarve('"Hello"\n', { carveOptions: { extensions } }), '«Hello»\n')
  assert.match(await convertCarve('{.note}\n"Hello"\n', { htmlBlocks: true, carveOptions: { extensions } }), /«Hello»/)
})

test('a page format in frontmatter wins over the site format', async () => {
  const page = (format) => `---\nmdx:\n  format: ${format}\n---\n\nSee <https://example.com>.\n\n{.note}\nA\n`
  const mdx = await convertCarve(page('mdx'), { markdownFormat: 'md', htmlBlocks: true })
  assert.match(mdx, /See \[https:\/\/example\.com\]/)
  assert.match(mdx, /dangerouslySetInnerHTML/)
  for (const format of ['md', 'detect']) {
    const md = await convertCarve(page(format), { markdownFormat: 'mdx', htmlBlocks: true })
    assert.match(md, /See <https:\/\/example\.com>/)
    assert.match(md, /<div class="carve-html"><p class="note">A<\/p><\/div>/)
  }
})

test('frontmatter strings that look like dates or numbers stay strings', async () => {
  const strings = { title: '2025-01-02', time: '2025-01-02T10:00:00Z', octal: '0o12', signed: '-0o12', half: '-.5', binary: '0b11' }
  const yaml = Object.entries(strings).map(([key, value]) => `${key}: "${value}"\n`).join('')
  for (const source of [`---\n${yaml}---\n\nx\n`, `--- json\n${JSON.stringify(strings)}\n---\n\nx\n`]) {
    assert.deepEqual((await hostRead(await convertCarve(source))).frontMatter, strings)
  }
})

test('YAML frontmatter reaches Docusaurus with the types the author wrote', async () => {
  const yaml = 'id: 2025-1-2\ndate: 2025-01-02\ntime: 2025-01-02 10:00:00 +00:15\nlabel: "1_000" # quoted\ntext: |-\n  hello   \n'
  const expected = (await hostRead(`---\n${yaml}---\n\nx\n`)).frontMatter
  assert.deepEqual((await hostRead(await convertCarve(`---\n${yaml}---\n\nx\n`))).frontMatter, expected)
  const titled = await hostRead(await convertCarve(`---\n${yaml}---\n\n= Ask jane@example.org\n`))
  assert.deepEqual(titled.frontMatter, { ...expected, title: 'Ask jane@example.org' })
  const dashes = await hostRead(await convertCarve('---\n---foo: test\ndraft: true\n---\n\nx\n'))
  assert.deepEqual(dashes.frontMatter, { '---foo': 'test', draft: true })
  await assert.rejects(() => convertCarve('---\n2025-01-02\n---\n\nx\n'), /must be a mapping/)
})

test('unquoted YAML numbers mean what Docusaurus reads in them', async () => {
  for (const value of ['-.5', '+.5', '-.5e3', '1e400', '-1.5E+400', '.5', '-0.5', '1.50', '1e3', '-.inf', '0o12', '-0o12', '1_000', '!!float 1.5']) {
    for (const yaml of [`title: ${value} # note`, `a: [${value}]`, `${value}: x`]) {
      const page = `---\n${yaml}\n---\n\nx\n`
      assert.deepEqual((await hostRead(await convertCarve(page))).frontMatter, (await hostRead(page)).frontMatter, yaml)
    }
  }
})

test('strictLosses counts the losses of the page, not of the htmlBlocks comparison', async () => {
  const strict = { htmlBlocks: true, carveOptions: { strictLosses: true } }
  assert.match(await convertCarve('{.note}\nA\n', strict), /<p class=\\"note\\">A<\/p>/)
  await assert.rejects(() => convertCarve('{.note}\nA\n', { ...strict, htmlBlocks: false }), /markdown-attributes-dropped/)
  await assert.rejects(() => convertCarve('{.note}\nA [x](other.md)\n', strict), /markdown-attributes-dropped/)
})

test('htmlBlocks resolves reference links, images and abbreviations inside the HTML', async () => {
  const warnings = []
  const markdown = await convertCarve('![A][logo]\n^ Caption\n\n{.note}\nSee [site][logo], a CPU.\n\n[logo]: https://example.com/logo.png\n\n*[CPU]: central unit\n', {
    htmlBlocks: true,
    markdownFormat: 'md',
    onWarnings: (items) => warnings.push(...items),
  })
  assert.match(markdown, /<figure>&#10;  <img src="https:\/\/example\.com\/logo\.png" alt="A">&#10;  <figcaption>Caption<\/figcaption>/)
  assert.match(markdown, /<p class="note">See <a href="https:\/\/example\.com\/logo\.png">site<\/a>, a <abbr title="central unit">CPU<\/abbr>\.<\/p>/)
  assert.deepEqual(warnings, [])
  assert.doesNotMatch(markdown, /^\[logo\]:|^\*\[CPU\]:/m)
  const leading = await hostRead(await convertCarve('[a]: https://example.com\n\n= Hello\n\n{.note}\nA [site][a].\n', { htmlBlocks: true }))
  assert.equal(leading.contentTitle, 'Hello')
  const shared = await convertCarve('{.note}\nA [site][a], a CPU.\n\nB [site][a], a CPU.\n\n[a]: https://example.com\n\n*[CPU]: central unit\n', { htmlBlocks: true })
  assert.match(shared, /B \[site\]\(https:\/\/example\.com\), a <abbr title="central unit">CPU<\/abbr>/)
})

test('htmlBlocks follows a long chain of footnotes', async () => {
  const notes = Array.from({ length: 1200 }, (_, i) => `[^${i}]: See [^${i + 1}].\n\n`).join('')
  assert.match(await convertCarve(`Start[^0].\n\n${notes}[^1200]: End.\n`, { htmlBlocks: true }), /^Start\[\^0\]\./)
})

test('htmlBlocks warns about a footnote only when the block loses something', async () => {
  const rules = async (source) => {
    const warnings = []
    await convertCarve(source, { htmlBlocks: true, onWarnings: (items) => warnings.push(...items) })
    return warnings.map((warning) => warning.rule)
  }
  assert.deepEqual(await rules('Plain[^a].\n\n[^a]: See [^b].\n\n[^b]: Two.\n'), [])
  assert.ok((await rules('{.note}\nPlain[^a].\n\n[^a]: One.\n')).includes('html-block-footnote'))
})

test('htmlBlocks links to a heading with the id Docusaurus gives it', async () => {
  const links = async (source, options) => {
    const markdown = await convertCarve(source, { htmlBlocks: true, markdownFormat: 'md', ...options })
    return [...markdown.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
  }
  assert.deepEqual(await links('= A\n\n== Hello\n\n{.note}\n[Bad](#Hello)\n'), ['#hello'])
  const headings = '= A\n\n== Hello World\n\n== Hello World\n\n{#My-ID}\n== Custom\n\n'
  assert.deepEqual(await links(`${headings}{.note}\n[1](#Hello-World-2) [2](#My-ID) [3][ref] [4](#Hello-World)\n\n[ref]: #Hello-World\n`), ['#hello-world-1', '#custom', '#hello-world', '#hello-world'])
  const other = ['#nope-X', '#a(b)', '#%3Cp%3E', 'https://example.com/#Hello-World']
  assert.deepEqual(await links(`${headings}{.note}\n${other.map((href) => `[x](${href})`).join(' ')}\n`), other)
  // Footnotes end the Markdown and can hold links of their own.
  assert.deepEqual(await links(`${headings}t[^a] ^[in]\n\n{.note}\n[1](#Hello-World-2)\n\n[^a]: see \`[](#other)\`\n`), ['#hello-world-1'])
  // A heading inside the HTML keeps its Carve id.
  assert.deepEqual(await links('= A\n\n{.box}\n:::\n== Inner Head\n\n[x](#Inner-Head)\n:::\n\n== Inner Head\n'), ['#Inner-Head'])
  // With `maintainCase` Docusaurus keeps the capitals.
  assert.deepEqual(await links('= A\n\n== Hello\n\n{.note}\n[Bad](#Hello)\n', { maintainCase: true }), ['#Hello'])
  const lost = []
  await convertCarve('= A\n\n== Hello\n\n{.note}\n[x](#Hello)\n', { htmlBlocks: true, carveOptions: { profile: 'minimal' }, onWarnings: (items) => lost.push(...items) })
  assert.ok(lost.length > 0 && lost.every((warning) => warning.line), 'the search for the ids reports nothing')
  const mdx = await convertCarve('= A\n\n== Hello\n\n{.note}\n[Bad](#Hello)\n', { htmlBlocks: true })
  assert.match(mdx, /<a href=\\"#hello\\">Bad<\/a>/)
})

test('counts positions as the engine does', async () => {
  const { positionOf } = await import('@markup-carve/carve')
  const link = '[x](#missing)'
  for (const text of [`\uFEFF${link}\n`, `= A\n\n😀 ${link}\r\n\r\nä ${link} ${link}\n\n`, `= A\r\r€😀 ${link}\r\r`, `${'é😀 '.repeat(300)}${link} `.repeat(3)]) {
    const expected = [...text.matchAll(/\[x\]/g)].map((match) => positionOf(text, Buffer.byteLength(text.slice(0, match.index))))
    let warnings = []
    await convertCarve(text, { lint: true, onWarnings: (items) => { warnings = items } })
    assert.deepEqual(warnings.map(({ line, column }) => ({ line, column })), expected)
  }
})

test('reads an included file once to place its warnings', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-positions-'))
  await writeFile(path.join(root, 'part.crv'), '[x](#missing)\n\n'.repeat(20))
  const count = async (source) => {
    const read = t.mock.method(fs, 'readFileSync')
    syncBuiltinESMExports()
    let warnings = []
    await convertCarve(source, { lint: true, sourcePath: path.join(root, 'page.crv'), onWarnings: (items) => { warnings = items } })
    const calls = read.mock.calls.filter((call) => String(call.arguments[0]).endsWith('part.crv')).length
    read.mock.restore()
    syncBuiltinESMExports()
    return { calls, warnings: warnings.length }
  }
  assert.deepEqual(await count('= A\n\n{{ part.crv }}\n'), { calls: 1, warnings: 20 })
})

test('a link that leaves the docs directory and comes back finds a Carve page named as .md', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-'))
  const docs = path.join(root, 'docs')
  await mkdir(path.join(docs, 'sub'), { recursive: true })
  await writeFile(path.join(docs, 'b.crv'), '= B\n')
  await writeFile(path.join(docs, 'sub', 'c.crv'), '= C\n')
  await writeFile(path.join(docs, 'a.crv'), '[1](../docs/b.md) [2](../docs/b.md#x) [3](../docs/sub/c.md) [4](../docs/b.crv) [5](b.md) [6](../docs/none.md)\n')
  await writeFile(path.join(docs, 'sub', 'd.crv'), '[7](../../docs/b.md) [8](../b.md)\n')
  await prepareDocs(docs, path.join(root, 'out'))
  const targets = async (page) => [...(await readFile(path.join(root, 'out', page), 'utf8')).matchAll(/\]\(([^)]*)\)/g)].map((match) => match[1])
  assert.deepEqual(await targets('a.md'), ['./b.md', './b.md#x', './sub/c.md', './b.md', 'b.md', '../docs/none.md'])
  assert.deepEqual(await targets('sub/d.md'), ['../b.md', '../b.md'])
})
