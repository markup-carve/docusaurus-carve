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
  return { siteDir, mirror, docs: loadedVersions[0].docs.sort((a, b) => a.id.localeCompare(b.id)) }
}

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
