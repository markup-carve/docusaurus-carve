import * as contentDocsModule from '@docusaurus/plugin-content-docs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { Globby, normalizeUrl, posixPath } from '@docusaurus/utils'
import { fileURLToPath } from 'node:url'
import { formatWarning, prepareDocs } from './prepare.mjs'

// src/ and the bundled dist/ both sit one level below the package root.
const packageRoot = path.resolve(typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url)), '..')
export const prismClientModule = path.join(packageRoot, 'client', 'prism-carve.js')

export function validateOptions(args) {
  const { carveOptions, includes, includeRoot, lint, prism, htmlBlocks, ...docsOptions } = args.options
  const validated = contentDocsModule.validateOptions({ ...args, options: docsOptions })
  return { ...validated, carveOptions, includes, includeRoot, lint, prism, htmlBlocks }
}

/**
 * Removes the pages from the mirror that an `exclude` pattern names as `.crv`. The docs plugin applies
 * all other patterns itself, and extending them here would also change the older versions, which share
 * them. Partials it does not publish stay for imports.
 */
async function removeExcludedPages({ include, exclude }, sourcePath, mirrorPath, pages) {
  const ignore = exclude.filter((pattern) => /(?<![\w-])crv(?![\w/-])/.test(pattern))
  if (!ignore.length || !pages.size) return
  const select = async (patterns, cwd, options) => new Set((await Globby(patterns, { cwd, ...options })).map((file) => path.posix.normalize(file)))
  const [published, kept] = await Promise.all([
    select(include, mirrorPath, { ignore: exclude }),
    select('**/*.crv', sourcePath, { dot: true, ignore }),
  ])
  for (const [page, source] of pages) if (published.has(page) && !kept.has(source)) await rm(path.join(mirrorPath, page))
}

/**
 * A thin wrapper around Docusaurus' official docs plugin. Carve sources are
 * converted to Markdown in generatedFilesDir before the official plugin loads
 * them, retaining its routes, sidebars, versioning, search metadata and theme.
 */
export default async function docusaurusCarve(context, options = {}) {
  const sourcePath = path.resolve(context.siteDir, options.path ?? 'docs')
  const mirrorPath = path.join(context.generatedFilesDir, 'docusaurus-carve', options.id ?? 'default')
  const carveOptions = options.carveOptions ?? {}
  // The mirror is written as .md, which `detect` reads as CommonMark.
  const siteFormat = context.siteConfig?.markdown?.format ?? 'mdx'
  const includeOptions = {
    lint: options.lint,
    htmlBlocks: options.htmlBlocks,
    markdownFormat: siteFormat === 'mdx' ? 'mdx' : 'md',
    includes: options.includes,
    includeRoot: options.includeRoot ? path.resolve(context.siteDir, options.includeRoot) : undefined,
  }
  const docsOptions = { ...options, path: mirrorPath }
  delete docsOptions.carveOptions
  delete docsOptions.includes
  delete docsOptions.includeRoot
  delete docsOptions.lint
  delete docsOptions.prism
  delete docsOptions.htmlBlocks

  const { include, exclude, editUrl } = options
  const mirrorDir = posixPath(path.relative(context.siteDir, mirrorPath))
  const sourceDir = posixPath(path.relative(context.siteDir, sourcePath))
  let pages = new Map()
  if (typeof editUrl === 'function') {
    docsOptions.editUrl = (params) => editUrl(params.versionDocsDirPath === mirrorDir
      ? { ...params, versionDocsDirPath: sourceDir, docPath: pages.get(params.docPath) ?? params.docPath }
      : params)
  }

  let includes = []
  let loaded = false
  const prepare = async () => {
    const result = await prepareDocs(sourcePath, mirrorPath, { carveOptions, ...includeOptions })
    includes = result.includes
    for (const warning of result.warnings) console.warn(`docusaurus-carve: ${formatWarning(warning, context.siteDir)}`)
    pages = result.pages
    if (include && exclude) await removeExcludedPages({ include, exclude }, sourcePath, mirrorPath, pages)
  }
  await prepare()
  const contentDocs = typeof contentDocsModule.default === 'function'
    ? contentDocsModule.default
    : contentDocsModule.default.default
  const docsPlugin = await contentDocs(context, docsOptions)
  const originalLoadContent = docsPlugin.loadContent?.bind(docsPlugin)
  const originalWatchPaths = docsPlugin.getPathsToWatch?.bind(docsPlugin)

  const load = async () => {
    await prepare()
    loaded = true
    const content = await originalLoadContent?.()
    if (typeof editUrl === 'string') {
      const mirrorUrl = `${normalizeUrl([editUrl, mirrorDir])}/`
      for (const doc of content?.loadedVersions.flatMap((version) => version.docs) ?? []) {
        if (!doc.editUrl?.startsWith(mirrorUrl)) continue
        const page = doc.editUrl.slice(mirrorUrl.length)
        doc.editUrl = normalizeUrl([editUrl, sourceDir, pages.get(page) ?? page])
      }
    }
    return content
  }
  let current = Promise.resolve()
  let next

  return {
    ...docsPlugin,
    loadContent() {
      // The dev server starts a load for every changed file, and two at once would write the same mirror. So one
      // load runs at a time, and the changes that come in meanwhile share the next one.
      next ??= current.catch(() => {}).then(() => {
        next = undefined
        return load()
      })
      current = next
      return next
    },
    getClientModules() {
      const own = options.prism === false ? [] : [prismClientModule]
      return [...(docsPlugin.getClientModules?.() ?? []), ...own]
    },
    getPathsToWatch() {
      const outside = (directory) => (file) => !path.resolve(context.siteDir, file).startsWith(directory + path.sep)
      const others = (originalWatchPaths?.() ?? []).filter(outside(mirrorPath))
      // `write-heading-ids` rewrites these files and `write-translations` parses them, both before any content is loaded.
      if (!loaded) return [path.join(sourcePath, '**', '*.{crv,md,mdx,json,yml,yaml}'), ...others]
      return [path.join(sourcePath, '**', '*'), ...includes.filter(outside(sourcePath)), ...others]
    },
  }
}

export { convertCarve, embedHtml, formatWarning, MarkdownWriterUnavailableError, prepareDocs } from './prepare.mjs'
