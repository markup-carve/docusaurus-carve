import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import docusaurusCarve, { validateOptions } from '../src/index.mjs'

const require = createRequire(import.meta.url)
const { loadContext } = require('@docusaurus/core/lib/server/site')
const { normalizePluginOptions } = require('@docusaurus/utils-validation')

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
  return { siteDir, mirror, versions: loadedVersions, docs: loadedVersions[0].docs.sort((a, b) => a.id.localeCompare(b.id)) }
}

const ids = ({ docs }) => docs.map((doc) => doc.id)

test('include and exclude match Carve pages under their source name', async () => {
  const files = { 'docs/public.crv': '= Public\n', 'docs/a (b)/private.crv': '= Private\n', 'docs/plain.md': '# Plain\n', 'docs/_part.crv': 'Part.\n' }
  const defaults = await loadDocs({ ...files, 'docs/_parts/x.crv': 'Part.\n' })
  assert.deepEqual(ids(defaults), ['a (b)/private', 'plain', 'public'])
  assert.equal(await readFile(path.join(defaults.mirror, '_parts', 'x.md'), 'utf8'), 'Part.\n')
  assert.deepEqual(ids(await loadDocs(files, { exclude: ['**/private.crv', '**/_*'] })), ['plain', 'public'])
  assert.deepEqual(ids(await loadDocs(files, { include: ['**/*.crv'] })), ['a (b)/private', 'public'])
  assert.deepEqual(ids(await loadDocs(files, { include: ['**/*.{md,crv}', '!**/private.crv'], exclude: ['**/_*'] })), ['plain', 'public'])
  assert.deepEqual(ids(await loadDocs(files, { include: ['**/*.{md,crv}', '!**/private.md'] })), ['plain', 'public'])
  assert.deepEqual(ids(await loadDocs(files, { include: ['**/*.md', '!**/p*.crv', '**/public.crv'] })), ['plain', 'public'])
  assert.deepEqual(ids(await loadDocs(files, { include: ['!**/private.md', '**/*.crv'] })), ['a (b)/private', 'public'])
  const flat = { 'docs/public.crv': '= Public\n', 'docs/private.crv': '= Private\n' }
  assert.deepEqual(ids(await loadDocs(flat, { exclude: ['!(public).crv'] })), ['public'])
  assert.deepEqual(ids(await loadDocs(flat, { exclude: ['./private.crv'] })), ['public'])
  assert.deepEqual(ids(await loadDocs(flat, { include: ['./public.crv'] })), ['public'])
  assert.deepEqual(ids(await loadDocs(flat, { include: ['./public.md'] })), ['public'])
  assert.deepEqual(ids(await loadDocs(flat, { include: ['**/*.md', '!**/private.md', '**/*.md'] })), ['public'])
  const hidden = { ...files, 'docs/.hidden/a.crv': '= A\n' }
  assert.deepEqual(ids(await loadDocs(hidden, { include: ['.hidden/*.md'] })), ['.hidden/a'])
  assert.deepEqual(ids(await loadDocs(hidden, { include: ['.hidden/*.crv'] })), ['.hidden/a'])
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
