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

/** Glob matching among the files of one extension, with the include and ignore semantics Docusaurus uses. */
function fileMatcher(cwd, extension) {
  const list = async (patterns, options) => (await Globby(patterns, { cwd, ...options })).map((file) => path.posix.normalize(file))
  const every = `**/*${extension}`
  return {
    included: async (pattern) => new Set(await list([pattern])),
    ignored: async (patterns) => {
      const [all, left] = await Promise.all([list([every], { dot: true }), list([every], { dot: true, ignore: patterns })])
      const remaining = new Set(left)
      return new Set(all.filter((file) => !remaining.has(file)))
    },
  }
}

/**
 * Removes the pages from the mirror that `include` or `exclude` leave out under their `.crv` name.
 * Extending the options instead would also change the older versions, which share them. Partials the
 * docs plugin does not publish stay for imports.
 */
async function removeExcludedPages({ include, exclude }, sourcePath, mirrorPath, pages) {
  const names = [fileMatcher(sourcePath, '.crv'), fileMatcher(mirrorPath, '.md')]
  const steps = await Promise.all([...new Set(include)].map(async (pattern) => {
    const negated = pattern.startsWith('!')
    const [source, page] = await Promise.all(names.map((matcher) => (negated ? matcher.ignored([pattern.slice(1)]) : matcher.included(pattern))))
    return { negated, source, page }
  }))
  const excluded = await names[0].ignored(exclude)
  const published = (await Globby(include, { cwd: mirrorPath, ignore: exclude })).map((file) => path.posix.normalize(file))
  for (const page of published) {
    const source = pages.get(page)
    if (!source) continue
    // As in a glob list, the last pattern that matches decides.
    const last = steps.findLast((step) => step.source.has(source) || step.page.has(page))
    if (excluded.has(source) || last?.negated) await rm(path.join(mirrorPath, page))
  }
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

  const prepare = async () => {
    const result = await prepareDocs(sourcePath, mirrorPath, { carveOptions, ...includeOptions })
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

  return {
    ...docsPlugin,
    async loadContent() {
      await prepare()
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
    },
    getClientModules() {
      const own = options.prism === false ? [] : [prismClientModule]
      return [...(docsPlugin.getClientModules?.() ?? []), ...own]
    },
    getPathsToWatch() {
      const own = path.join(sourcePath, '**', '*.{crv,md,mdx,json,yml,yaml}')
      return [own, ...(originalWatchPaths?.() ?? [])]
    },
  }
}

export { convertCarve, embedHtml, formatWarning, MarkdownWriterUnavailableError, prepareDocs } from './prepare.mjs'
