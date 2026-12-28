import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import docusaurusCarve, { validateOptions } from '../src/index.mjs'

const require = createRequire(import.meta.url)
const { loadContext } = require('@docusaurus/core/lib/server/site')
const { normalizePluginOptions } = require('@docusaurus/utils-validation')
const { createProcessors } = require('@docusaurus/mdx-loader/lib/processor')

/** A site with `files`, and the docs the production content loader finds in it. */
async function loadDocs(files, options = {}) {
  const siteDir = await mkdtemp(path.join(tmpdir(), 'docusaurus-carve-site-'))
  const config = `module.exports = { title: 'T', url: 'https://example.com', baseUrl: '/' }\n`
  for (const [name, content] of Object.entries({ 'docusaurus.config.js': config, ...files })) {
    await mkdir(path.dirname(path.join(siteDir, name)), { recursive: true })
    await writeFile(path.join(siteDir, name), content)
  }
  const context = await loadContext({ siteDir })
  const plugin = await docusaurusCarve(context, validateOptions({ validate: normalizePluginOptions, options }))
  const { loadedVersions } = await plugin.loadContent()
  const mirror = path.join(context.generatedFilesDir, 'docusaurus-carve', 'default')
  return { siteDir, mirror, plugin, versions: loadedVersions, docs: loadedVersions[0].docs.sort((a, b) => a.id.localeCompare(b.id)) }
}

const ids = ({ docs }) => docs.map((doc) => doc.id)

test('an exclude pattern that names a Carve source leaves its page out', async () => {
  const files = { 'docs/public.crv': '= Public\n', 'docs/a (b)/private.crv': '= Private\n', 'docs/plain.md': '# Plain\n', 'docs/_part.crv': 'Part.\n' }
  const defaults = await loadDocs({ ...files, 'docs/_parts/x.crv': 'Part.\n' })
  assert.deepEqual(ids(defaults), ['a (b)/private', 'plain', 'public'])
  assert.equal(await readFile(path.join(defaults.mirror, '_parts', 'x.md'), 'utf8'), 'Part.\n')
  for (const pattern of ['**/private.crv', '**/private[.]crv', '{a*/private.crv,sub/other.md}', '**/priv*.{mdx,crv}', './a*/private.crv']) {
    assert.deepEqual(ids(await loadDocs(files, { exclude: [pattern, '**/_*'] })), ['plain', 'public'], pattern)
  }
  const flat = { 'docs/public.crv': '= Public\n', 'docs/private.crv': '= Private\n' }
  assert.deepEqual(ids(await loadDocs(flat, { exclude: ['!(public).crv'] })), ['public'])
  assert.deepEqual(ids(await loadDocs(flat, { include: ['**/*.md', './private.md'], exclude: ['private.crv'] })), ['public'])
  const folder = { 'docs/public.crv': '= Public\n', 'docs/sub/a.crv': '= A\n', 'docs/sub/b.md': '# B\n' }
  assert.deepEqual(ids(await loadDocs(folder, { include: ['sub/*.md', 'public.md'], exclude: ['sub', '**/x.crv'] })), ['public', 'sub/a', 'sub/b'])
})

test('a negated include pattern that names a Carve source leaves its page out', async () => {
  const files = { 'docs/public.crv': '= Public\n', 'docs/private.crv': '= Private\n', 'docs/plain.md': '# Plain\n', 'docs/sub/private.crv': '= Sub\n' }
  const include = async (...patterns) => ids(await loadDocs(files, { include: patterns }))
  for (const pattern of ['!**/private.crv', '!**/private.md', '!**/priv*.{md,crv}']) {
    assert.deepEqual(await include('**/*.md', pattern), ['plain', 'public'], pattern)
  }
  assert.deepEqual(await include('**/*.md', '!**/private.crv', '**/*.md'), ['plain', 'public'])
  // A later pattern includes a page again, however the pages are named.
  assert.deepEqual(await include('**/*.md', '!**/private.crv', 'sub/*.md'), ['plain', 'public', 'sub/private'])
  assert.deepEqual(await include('**/*.md', '!**/private.md', 'sub/*.md'), ['plain', 'public', 'sub/private'])
  assert.deepEqual(await include('**/*.md', '!**/private.crv', 'sub/*.crv'), ['plain', 'public', 'sub/private'])
})

test('an include pattern that names Carve sources stops the build when nothing else includes them', async () => {
  const files = { 'docs/public.crv': '= Public\n', 'docs/_part.crv': 'Part.\n', 'docs/plain.md': '# Plain\n' }
  await assert.rejects(loadDocs(files, { include: ['plain.md', '**/*.crv'] }), {
    message: 'docusaurus-carve: the include pattern "**/*.crv" names public.crv, but include patterns have to name a Carve page as .md',
  })
  for (const include of [['**/*.md', '**/*.crv'], ['**/*.{md,mdx,crv}']]) assert.deepEqual(ids(await loadDocs(files, { include })), ['plain', 'public'], include[0])
  assert.deepEqual(ids(await loadDocs(files, { include: ['plain.md', '**/*.crv'], exclude: ['public.crv', '**/_*'] })), ['plain'])
})

test('excluding a Carve page keeps a page of that name in an older version', async () => {
  const { versions } = await loadDocs({
    'versions.json': '["1.0"]',
    'versioned_docs/version-1.0/private.md': '# Old\n',
    'docs/private.crv': '= Private\n',
    'docs/public.crv': '= Public\n',
  }, { exclude: ['**/private.crv'] })
  assert.deepEqual(versions.map((version) => [version.versionName, version.docs.map((doc) => doc.id)]), [['current', ['public']], ['1.0', ['private']]])
})

test('watches every source file and the files included from outside the docs, but not the mirror', async () => {
  const { siteDir, mirror, plugin } = await loadDocs({
    'versions.json': '["1.0"]',
    'versioned_docs/version-1.0/old.md': '# Old\n',
    'sidebars.js': 'module.exports = {}\n',
    'docs/a.crv': '= A\n\n{{ code.ts @code:ts }}\n\n{{ ../shared/[id].crv }}\n\n{{ ../shared/gone.crv }}\n',
    'docs/code.ts': 'const a = 1\n',
    'shared/[id].crv': '{{ deep.crv }}\n',
    'shared/deep.crv': 'Deep.\n',
  }, { includeRoot: '.', sidebarPath: 'sidebars.js' })
  const watched = plugin.getPathsToWatch().map((file) => path.resolve(siteDir, file))
  const inSite = (...files) => files.map((file) => path.join(siteDir, file))
  for (const file of inSite('docs/**/*', 'shared/[id].crv', 'shared/deep.crv', 'sidebars.js', 'versioned_docs/version-1.0/**/*.{md,mdx}')) assert.ok(watched.includes(file), file)
  assert.deepEqual(watched.filter((file) => file.startsWith(mirror)), [])
  assert.equal(new Set(watched).size, watched.length)
})

test('lists only pages and metadata before content is loaded, for the commands that rewrite or parse the files', async () => {
  const { siteDir } = await loadDocs({ 'docs/a.crv': '{{ code.ts @code:ts }}\n', 'docs/code.ts': 'const =\n' })
  const context = await loadContext({ siteDir })
  const plugin = await docusaurusCarve(context, validateOptions({ validate: normalizePluginOptions, options: {} }))
  assert.deepEqual(plugin.getPathsToWatch().filter((file) => file.startsWith(path.join(siteDir, 'docs'))), [path.join(siteDir, 'docs', '**', '*.{crv,md,mdx,json,yml,yaml}')])
})

test('loads that overlap do not disturb each other', async () => {
  const { siteDir, plugin } = await loadDocs(Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`docs/p${i}.crv`, `= P${i}\n`])))
  const first = plugin.loadContent()
  await writeFile(path.join(siteDir, 'docs', 'late.crv'), '= Late\n')
  const contents = await Promise.all([first, ...Array.from({ length: 5 }, () => plugin.loadContent())])
  for (const content of contents.slice(1)) assert.equal(content.loadedVersions[0].docs.length, 21)
  await writeFile(path.join(siteDir, 'docs', 'late.md'), '# Late\n')
  await assert.rejects(plugin.loadContent(), /map to the same/)
  await rm(path.join(siteDir, 'docs', 'late.md'))
  assert.equal((await plugin.loadContent()).loadedVersions[0].docs.length, 21)
})

test('edit links point at the source files', async () => {
  const files = { 'docs/a.crv': '= A\n', 'docs/b.md': '# B\n' }
  const expected = ['https://example.com/edit/main/docs/a.crv', 'https://example.com/edit/main/docs/b.md']
  const editUrl = (options) => loadDocs(files, options).then(({ docs }) => docs.map((doc) => doc.editUrl))
  assert.deepEqual(await editUrl({ editUrl: 'https://example.com/edit/main/' }), expected)
  assert.deepEqual(await editUrl({ editUrl: 'https://example.com/edit/main', editCurrentVersion: true }), expected)
  assert.deepEqual(await editUrl({ editUrl: ({ versionDocsDirPath, docPath }) => `https://example.com/edit/main/${versionDocsDirPath}/${docPath}` }), expected)
})

test('links to Carve pages and to files outside the docs work from the mirror', async () => {
  const { siteDir, mirror } = await loadDocs({
    'art/my logo.svg': '<svg/>',
    'docs/in.png': '',
    'art/logo': '',
    'docs/b.crv': '= B\n',
    'docs/sub/b.md': '# Other B\n',
    LICENSE: 'MIT',
    'docs/sub/a.crv': '[1](../b.crv?q#x) [2](/b.crv) [3](b.crv) [4][ref] [5](gone.crv) [6](../../LICENSE) [7][lic]\n\n![Logo](../../art/my%20logo.svg) ![In](../in.png) ![Gone](../../art/gone.svg) ![Bare](../../art/logo)\n\n[ref]: ../b.crv\n\n[lic]: ../../LICENSE\n',
  })
  const markdown = await readFile(path.join(mirror, 'sub', 'a.md'), 'utf8')
  assert.match(markdown, /^\[1\]\(\.\.\/b\.md\?q#x\) \[2\]\(\/b\.md\) \[3\]\(\/b\.md\) \[4\]\(\.\.\/b\.md\) \[5\]\(gone\.crv\) \[6\]\(\.\.\/\.\.\/LICENSE\) \[7\]\(\.\.\/\.\.\/LICENSE\)$/m)
  const logo = /!\[Logo\]\(([^)]*)\)/.exec(markdown)[1]
  assert.equal(path.join(mirror, 'sub', decodeURIComponent(logo)), path.join(siteDir, 'art', 'my logo.svg'))
  assert.match(markdown, /!\[In\]\(\.\.\/in\.png\) !\[Gone\]\(\.\.\/\.\.\/art\/gone\.svg\) !\[Bare\]\((?!\.\.\/\.\.\/art)/)
})

test('links that leave the docs and come back, and paths that cannot be probed, keep the build going', async () => {
  const { siteDir, mirror } = await loadDocs({
    'examples/demo.crv': '= Demo\n',
    'docs/b.crv': '= B\n',
    'docs/c.md': '# C\n',
    'docs/in.png': '',
    'docs/a.crv': `[1](../docs/b.crv#x) [2](../docs/c.md) ![3](../docs/in.png) [4](../docs/route) [8](v1.0/) [9](../docs/v1.0)\n\n[5](../examples/demo.crv)\n\n[6](../missing%00.pdf) [7](../${'x'.repeat(300)}.pdf)\n`,
  })
  const [first, , download, , probed] = (await readFile(path.join(mirror, 'a.md'), 'utf8')).split('\n')
  assert.equal(first, '[1](./b.md#x) [2](./c.md) ![3](./in.png) [4](../docs/route) [8](v1.0/) [9](../docs/v1.0)')
  assert.equal(path.join(mirror, /\((.*)\)/.exec(download)[1]), path.join(siteDir, 'examples', 'demo.crv'))
  assert.equal(probed, `[6](../missing%00.pdf) [7](../${'x'.repeat(300)}.pdf)`)
})

/** The mirror page `name` as Docusaurus' own MDX loader compiles it. */
async function compile({ plugin, mirror }, name) {
  const { options } = plugin.configureWebpack().module.rules[0].use[0]
  const { mdProcessor, mdxProcessor } = await createProcessors({ options: { ...options, markdownConfig: { ...options.markdownConfig, hooks: { onBrokenMarkdownImages: 'throw', onBrokenMarkdownLinks: 'ignore' } } } })
  const filePath = path.join(mirror, name)
  const processor = name.endsWith('.mdx') ? mdxProcessor : mdProcessor
  return (await processor.process({ content: await readFile(filePath, 'utf8'), filePath, frontMatter: {}, compilerName: 'client' })).content
}

test('ordinary pages reach images and files outside the docs', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
  const body = '# Plain\n\n![Logo](../../art/my%20logo.svg#dark) [Terms](../../art/terms.pdf) ![In](../in.svg) [Back](../../docs/other.md)\n\n`![Logo](../../art/my%20logo.svg)`\n'
  const jsx = '<div>\n![Logo](../../art/my%20logo.svg)\n</div>\n'
  const site = await loadDocs({
    'art/my logo.svg': svg,
    'art/terms.pdf': '',
    'docs/in.svg': svg,
    'docs/other.md': '# Other\n',
    'docs/page.crv': '![Logo](../art/my%20logo.svg)\n',
    'docs/sub/plain.md': body,
    'docs/sub/jsx.mdx': `${body}\n${jsx}`,
  })
  for (const name of ['sub/plain.md', 'sub/jsx.mdx', 'page.md']) {
    const required = [...(await compile(site, name)).matchAll(/!(\.[^!"]*)"\)/g)].map((match) => path.join(site.mirror, path.dirname(name), match[1]))
    const logo = path.join(site.siteDir, 'art', 'my logo.svg')
    const expected = { 'sub/plain.md': [logo, 'terms', 'in'], 'sub/jsx.mdx': [logo, 'terms', 'in', logo], 'page.md': [logo] }[name]
      .map((file) => ({ terms: path.join(site.siteDir, 'art', 'terms.pdf'), in: path.join(site.mirror, 'in.svg') })[file] ?? file)
    assert.deepEqual(required, expected, name)
  }
  assert.match(await compile(site, 'sub/plain.md'), /href: "\.\.\/other\.md"/)
  assert.equal(await readFile(path.join(site.mirror, 'sub', 'plain.md'), 'utf8'), body)
})
