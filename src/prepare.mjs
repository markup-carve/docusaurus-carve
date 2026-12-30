import { readFileSync, statSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { posixPath } from '@docusaurus/utils'

/** Options a Carve 0.2 parse reads; every other carveOptions key, and `extensions`, goes to the writers. */
const PARSE_OPTIONS = new Set(['extensions', 'headingIds'])
/** Options the HTML renderer has and the Markdown writer refuses. */
const HTML_OPTIONS = new Set(['mode', 'allowLosses', 'renderers', 'codeBlockRenderer', 'symbols', 'labels', 'sourceLines', 'sections', 'xrefDisplay', 'rawHtml', 'softBreak', 'idPrefix'])

/** Thrown while the engine has no Markdown writer, which the Docusaurus mirror is written with. */
export class MarkdownWriterUnavailableError extends Error {
  constructor() {
    super('docusaurus-carve: the Carve 0.2 Markdown writer is not available yet in this @markup-carve/carve build (markup-carve/carve-js#5076); the Docusaurus mirror is written in Markdown, so pages cannot be converted until it lands')
    this.name = 'MarkdownWriterUnavailableError'
    this.code = 'writer-unavailable'
  }
}

/**
 * The engine's writer registry with the Markdown writer, or null while the engine has none.
 * The Markdown writer comes from the engine's export entry, which registers it on a registry.
 */
export async function markdownRegistry() {
  const carve = await import('@markup-carve/carve')
  const registry = carve.createWriterRegistry()
  if (!registry.has('markdown')) {
    let exportsModule
    try {
      exportsModule = await import('@markup-carve/carve/export')
    } catch {
      return null
    }
    exportsModule.registerExports?.(registry)
  }
  return registry.has('markdown') ? registry : null
}

function splitOptions(carveOptions) {
  const entries = Object.entries(carveOptions)
  const htmlOptions = Object.fromEntries(entries.filter(([key]) => key !== 'headingIds'))
  return {
    parseOptions: Object.fromEntries(entries.filter(([key]) => PARSE_OPTIONS.has(key))),
    htmlOptions,
    markdownOptions: Object.fromEntries(Object.entries(htmlOptions).filter(([key]) => !HTML_OPTIONS.has(key))),
  }
}

/** Bytes between two entries of a file's list of character counts. */
const COUNT_STEP = 256

/**
 * Finds the line and column of byte offsets in `text` as the engine's `positionOf` does, which reads the
 * text from the start on every call.
 */
function positionFinder(text) {
  const bytes = Buffer.from(text, 'utf8')
  // A byte order mark takes no column.
  const lineStarts = [text.startsWith('\uFEFF') ? 3 : 0]
  const counts = []
  let characters = 0
  for (let at = 0; at < bytes.length; at++) {
    if (at % COUNT_STEP === 0) counts.push(characters)
    const byte = bytes[at]
    if ((byte & 0xc0) !== 0x80) characters++
    if (byte === 0x0a) lineStarts.push(at + 1)
  }
  counts.push(characters)
  const charactersBefore = (offset) => {
    const step = Math.floor(offset / COUNT_STEP)
    let count = counts[step]
    for (let at = step * COUNT_STEP; at < offset; at++) if ((bytes[at] & 0xc0) !== 0x80) count++
    return count
  }
  return (startOffset) => {
    const offset = Math.max(lineStarts[0], Math.min(startOffset, bytes.length))
    let line = 0
    let end = lineStarts.length
    while (end - line > 1) {
      const middle = (line + end) >> 1
      if (lineStarts[middle] <= offset) line = middle
      else end = middle
    }
    return { line: line + 1, column: charactersBefore(offset) - charactersBefore(lineStarts[line]) + 1 }
  }
}

const INCLUDE_BYTES = 8388608

/** Drops the byte order mark of included files, which the engine counts in a section but not in a whole file. */
function markless(resolve) {
  return (request) => {
    const answer = resolve(request)
    const { text } = answer
    // The engine refuses a text over its cap by this length.
    if (text === undefined || Buffer.byteLength(text) > INCLUDE_BYTES) return answer
    if (typeof text === 'string') return { ...answer, text: text.replace(/^\uFEFF/, '') }
    return text[0] === 0xef && text[1] === 0xbb && text[2] === 0xbf ? { ...answer, text: text.subarray(3) } : answer
  }
}

/** Turns the engine's diagnostics for a page into warnings, reading the page and each included file once. */
function warningReader(source, includeRoot) {
  const finders = new Map()
  const finderOf = (file) => {
    if (!finders.has(file)) {
      let finder
      try {
        finder = positionFinder(file === undefined ? source : readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      } catch {
        finder = () => ({})
      }
      finders.set(file, finder)
    }
    return finders.get(file)
  }
  return (diagnostic) => {
    const file = diagnostic.file === undefined ? undefined : includeRoot ? path.resolve(includeRoot, diagnostic.file) : diagnostic.file
    const at = diagnostic.range ? finderOf(file)(diagnostic.range.startOffset) : {}
    return { message: diagnostic.message, rule: diagnostic.code, severity: diagnostic.severity, ...at, ...(file ? { file } : {}) }
  }
}

// A malformed map or value is left for the engine to reject, never dropped here.
function lintRules(lint) {
  const given = lint.rules === undefined ? {} : lint.rules
  const prototype = given !== null && typeof given === 'object' ? Object.getPrototypeOf(given) : undefined
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError('docusaurus-carve: lint.rules must be a plain object of rule ids to \'on\' or \'off\'')
  const rules = Object.assign(Object.create(null), given)
  for (const rule of lint.enabledRules ?? []) if (!Object.hasOwn(rules, rule) || rules[rule] === 'off') rules[rule] = 'on'
  return rules
}

/** The includes left in a tree, each of which a writer reports as one loss. */
function countUnresolved(node) {
  if (!node || typeof node !== 'object') return 0
  const own = node.type === 'include' && !node.children ? 1 : 0
  return Object.values(node).reduce((count, value) => count + countUnresolved(value), own)
}

/** Whether the writer reports an include as such; a profile that drops includes makes each one a loss of its own. */
function reportsIncludes(registry, tree, markdownOptions) {
  const { diagnostics } = registry.write('markdown', { ...tree, children: [{ type: 'include', path: 'x' }] }, { ...markdownOptions, strictLosses: false, maxLosses: 1 })
  return diagnostics.some((diagnostic) => diagnostic.code === 'include-unresolved')
}

function rangeKey(diagnostic) {
  return `${diagnostic.file ?? ''}\0${diagnostic.range?.startOffset}\0${diagnostic.range?.endOffset}`
}

/** Docusaurus reads a signed `-.5` and an overflowing `1e400` as strings, where the `yaml` package reads numbers. */
function keepHostString(_, node) {
  if (typeof node.value !== 'number' || node.tag) return
  if (/^[-+]\.\d/.test(node.source) || (Math.abs(node.value) === Infinity && /\d[.e]/i.test(node.source))) node.value = node.source
}

/** Makes the `yaml` package quote strings such as `-0o12`, which Docusaurus reads as octal numbers. */
const HOST_OCTAL = { tag: 'tag:yaml.org,2002:int', default: true, test: /^[-+]?0o[0-7]+$/, resolve: Number }

export async function convertCarve(source, options = {}) {
  const [carve, { fileSystemResolver }, { parse: parseToml }, { parse: parseYaml, parseDocument: parseYamlDocument, visit: visitYaml, stringify: stringifyYaml }] = await Promise.all([
    import('@markup-carve/carve'), import('@markup-carve/carve/node'), import('smol-toml'), import('yaml'),
  ])
  const { parseOptions, htmlOptions, markdownOptions } = splitOptions(options.carveOptions ?? {})
  const sourcePath = options.sourcePath ? path.resolve(options.sourcePath) : undefined
  let includes
  let includeRoot
  if (sourcePath && (options.includes ?? true)) {
    // A configured root reaches the resolver unchanged, so a relative one is refused
    // instead of being rooted at the process working directory.
    if (options.includeRoot !== undefined && !path.isAbsolute(options.includeRoot)) {
      throw new Error(`docusaurus-carve: includeRoot must be an absolute path, got ${JSON.stringify(options.includeRoot)}`)
    }
    includeRoot = options.includeRoot ?? path.dirname(sourcePath)
    includes = { resolver: markless(fileSystemResolver(includeRoot)), file: path.relative(includeRoot, sourcePath).split(path.sep).join('/') }
  }
  const parsed = carve.parseWithDiagnostics(source, { ...parseOptions, ...(includes ? { includes } : {}), positions: true })
  const tree = parsed.tree
  const warningOf = warningReader(source, includeRoot)
  const warnings = parsed.diagnostics.map((diagnostic) => warningOf(diagnostic))
  // Only a block on line 1 is page frontmatter (C2-B-161, C2-B-233); a later typed block is document metadata (C2-B-232).
  const first = tree.children[0]
  const frontmatter = first?.type === 'frontmatter' && first.pos?.startLine === 1 ? first : undefined

  if (options.lint) {
    const lint = options.lint === true ? {} : options.lint
    const reported = new Set(warnings.map((warning) => `${warning.rule}\0${warning.message}`))
    const rules = lintRules(lint)
    const findings = carve.lint(source, { ...(includes ? { includes } : {}), extensions: parseOptions.extensions, rules })
    for (const finding of findings) {
      // A rule the site turned on reports even when the engine grades it a hint.
      if (finding.severity === 'hint' && !lint.hints && rules[finding.code] !== 'on') continue
      const warning = warningOf(finding)
      if (!reported.has(`${warning.rule}\0${warning.message}`)) warnings.push(warning)
    }
  }

  let data
  let yamlDocument
  if (frontmatter) {
    const { format: frontmatterFormat, value: content } = frontmatter
    // YAML with no content (blank or comments only) parses as null; that is an empty mapping.
    if (frontmatterFormat === 'yaml') {
      const parsedYaml = parseYamlDocument(content)
      data = parsedYaml.contents === null ? {} : parseYaml(content)
      if (parsedYaml.contents !== null) {
        visitYaml(parsedYaml, { Scalar: keepHostString })
        yamlDocument = parsedYaml
      }
    }
    else if (frontmatterFormat === 'toml') data = parseToml(content)
    else if (frontmatterFormat === 'json') data = content.trim() === '' ? {} : JSON.parse(content)
    else throw new Error(`Docusaurus Carve does not support frontmatter format ${JSON.stringify(frontmatterFormat)}`)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`Frontmatter${sourcePath ? ` in ${sourcePath}` : ''} must be a mapping of keys to values`)
    }
  }

  const registry = await markdownRegistry()
  if (!registry) {
    options.onWarnings?.(warnings.map((warning) => ({ ...warning, file: warning.file ?? sourcePath })))
    throw new MarkdownWriterUnavailableError()
  }
  if (includes) options.onIncludes?.(carve.includeDependencies(tree).flatMap(({ file }) => file === undefined ? [] : [path.resolve(includeRoot, file)]))
  // The frontmatter is written once, normalized, below.
  const children = tree.children.filter((child) => child.type !== 'frontmatter')
  const bodyTree = { ...tree, children: options.rewriteTarget ? rewriteTargets(children, options.rewriteTarget) : children }
  const results = []
  // Docusaurus reads `mdx.format` before the site's format; the mirror is .md, which `detect` reads as CommonMark.
  const pageFormat = data?.mdx?.format
  const format = pageFormat ? (pageFormat === 'mdx' ? 'mdx' : 'md') : options.markdownFormat ?? 'mdx'
  const mdx = format === 'mdx' ? await mdxSerializer() : undefined
  let body
  if (options.htmlBlocks) {
    body = await mixedBody(carve, registry, bodyTree, { htmlOptions, markdownOptions, maintainCase: options.maintainCase }, format, mdx, results, warnings)
  } else {
    const result = registry.write('markdown', bodyTree, markdownOptions)
    results.push(result)
    body = mdx ? mdx(result.output) : result.output
  }
  // A loss is something the Markdown the docs plugin reads no longer says. An include the
  // parse already reported is not reported again as the writer's include-unresolved loss.
  const includeFailures = new Set(parsed.diagnostics.filter((d) => d.code.startsWith('include-')).map(rangeKey))
  // Include failures the writer has not listed are in its suppressed count, though the parse reported them.
  let unlistedIncludes = countUnresolved(tree)
  let suppressedLosses = 0
  for (const result of results) {
    suppressedLosses += result.suppressedDiagnostics
    for (const diagnostic of result.diagnostics) {
      if (diagnostic.code === 'include-unresolved') unlistedIncludes--
      if (diagnostic.code === 'include-unresolved' && includeFailures.has(rangeKey(diagnostic))) continue
      warnings.push(warningOf(diagnostic))
    }
  }
  if (parsed.suppressedDiagnostics) warnings.push({ message: `${parsed.suppressedDiagnostics} more include diagnostics were not reported` })
  if (suppressedLosses && unlistedIncludes > 0 && reportsIncludes(registry, tree, markdownOptions)) suppressedLosses -= unlistedIncludes
  if (suppressedLosses > 0) warnings.push({ message: `${suppressedLosses} more export ${suppressedLosses === 1 ? 'loss was' : 'losses were'} not reported` })
  options.onWarnings?.(warnings.map((warning) => ({ ...warning, file: warning.file ?? sourcePath })))
  // Docusaurus would take a missing title from the raw first heading, separators included.
  const heading = data?.title === undefined ? mdx?.title : undefined
  if (heading) {
    data = { ...data, title: heading }
    yamlDocument?.set('title', heading)
  }
  // Docusaurus reads any page that opens with `---` as frontmatter.
  body = body.replace(/^---(?=\r?\n|$)/, '***').replace(/^(?=---)/, '\\')
  if (!data) return body
  // A YAML document keeps the author's quotes, so the host reads the types it was given.
  // In converted data, strings the host would read as a date or a number are quoted.
  const yaml = yamlDocument?.toString() ?? stringifyYaml(data, { version: '1.1', customTags: [HOST_OCTAL] })
  return `---\n${yaml.replace(/\n$/, '')}\n---\n\n${body}`
}

const SEPARATOR = { type: 'html', value: '<span />' }
/** Where to split text so that GFM's literal autolinks, which ignore escapes, do not link it. */
const LINK_BOUNDARY = /(?<=https?:)(?=\/\/)|(?<=(?<![a-z\d])www)(?=\.)|(?<=[-.\w+])(?=@[-\w]+\.)/i

const textOf = (node) => (node.type === 'html' ? '' : node.value ?? node.alt ?? node.children?.map(textOf).join('') ?? '')
const hasSeparator = (node) => (node.type === 'html' && node.value === SEPARATOR.value) || Boolean(node.children?.some(hasSeparator))

function prepareMdx(tree, markdown) {
  const visit = (node, parent, linked) => {
    // The writer's HTML is `<br>`, paired inline tags and the empty comment that keeps an address from linking.
    if (node.type === 'html') node.value = node.value.replaceAll('<!---->', SEPARATOR.value).replace(/<br>/g, '<br />')
    if (!node.children) return
    if (linked || node.type === 'link' || node.type === 'linkReference') return node.children.forEach((child) => visit(child, node, true))
    // A link that does not open with `<` or `[` is a literal autolink, which Carve wrote as text.
    const children = node.children.flatMap((child) => (child.type === 'link' && !/[<[]/.test(markdown[child.position.start.offset]) ? child.children : [child]))
    node.children = children.flatMap((child, index) => {
      if (child.type !== 'text') return [child]
      const parts = child.value.split(LINK_BOUNDARY).flatMap((value, part) => (part ? [SEPARATOR, { type: 'text', value }] : [{ type: 'text', value }]))
      // MDX reads a top-level paragraph that opens with `import` or `export` as a module statement.
      const module = index === 0 && node.type === 'paragraph' && parent === tree && /^(?:import|export)(?=\s|$)/.test(child.value)
      return module ? [SEPARATOR, ...parts] : parts
    })
    node.children.forEach((child) => visit(child, node, false))
  }
  visit(tree)
  return tree
}

/**
 * The writer targets CommonMark, where `<` and `{` are text; MDX reads them
 * as JSX and expressions. Rewriting through mdast escapes both wherever MDX
 * would parse them, and writes autolinks as `[url](url)`.
 */
async function mdxSerializer() {
  const [{ fromMarkdown }, { toMarkdown }, { gfm }, { gfmFromMarkdown, gfmToMarkdown }, { mdxToMarkdown }] = await Promise.all([
    import('mdast-util-from-markdown'), import('mdast-util-to-markdown'), import('micromark-extension-gfm'), import('mdast-util-gfm'), import('mdast-util-mdx'),
  ])
  // The transforms are what links escaped URLs.
  const mdastExtensions = gfmFromMarkdown().map(({ transforms, ...extension }) => extension)
  const serialize = (markdown) => {
    const tree = prepareMdx(fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions }), markdown)
    const [first] = tree.children
    serialize.title = first?.type === 'heading' && first.depth === 1 && hasSeparator(first) ? textOf(first) : undefined
    return toMarkdown(tree, writerOptions)
  }
  const writerOptions = {
    extensions: [gfmToMarkdown(), mdxToMarkdown()],
    resourceLink: true,
    bullet: '-',
    emphasis: '*',
    fences: true,
    listItemIndent: 'one',
    rule: '-',
  }
  return serialize
}

const KEEP_MARKDOWN = new Set(['heading', 'link_reference_definition'])
/** Definitions a block's references resolve against; they stay with the Markdown. */
const NOTE_TYPES = new Set(['footnote', 'abbreviation_def', 'citation_definition'])
const squash = (html) => html.replace(/\s+/g, ' ').trim()

/**
 * Markdown for every top-level block Markdown can carry, HTML for the rest.
 * A block can be carried when its Markdown, read back by Carve, renders the
 * same HTML. Headings always stay Markdown so Docusaurus keeps the TOC, and
 * so does a block with a footnote reference or a site-relative link or image.
 */
async function mixedBody(carve, registry, tree, options, format, mdx, results, warnings) {
  const { importDocument } = await import('@markup-carve/carve/import')
  const htmlOptions = { ...options.htmlOptions, sections: false }
  // The comparison only picks the blocks; losses count in what is written.
  const compareHtml = { ...htmlOptions, strictLosses: false }
  const compareMarkdown = { ...options.markdownOptions, strictLosses: false }
  const definitionsOf = definitionLookup(tree.children)
  const nonce = `carvehtml${Math.random().toString(36).slice(2)}x`
  const blocks = []
  const fragments = new Set()
  const embedded = new Set()
  const children = tree.children.map((child) => {
    if (KEEP_MARKDOWN.has(child.type) || NOTE_TYPES.has(child.type)) return child
    // Without its definitions a reference is written as literal text.
    const definitions = definitionsOf(child)
    const one = { ...tree, children: [child, ...definitions] }
    const html = registry.write('html', one, compareHtml).output
    const markdown = registry.write('markdown', one, compareMarkdown).output
    let reread
    try {
      reread = carve.render(importDocument(markdown, { from: 'gfm' }).tree, compareHtml)
    } catch {
      reread = undefined
    }
    if (reread !== undefined && squash(reread) === squash(html)) return child
    // Docusaurus numbers the footnotes and rewrites site-relative links and
    // images; inside HTML it does neither, so those blocks stay Markdown.
    const kept = keepReason(child)
    if (kept) {
      warnings.push({
        message: `Block holds ${kept.what}, so it stays Markdown and loses what Markdown cannot say`,
        rule: kept.rule,
        line: child.pos?.startLine,
        column: child.pos?.startColumn,
        ...(child.pos?.file ? { file: child.pos.file } : {}),
      })
      return child
    }
    if (!options.maintainCase) for (const href of outerFragments(one, html)) fragments.add(href)
    blocks.push(one)
    definitions.forEach((definition) => embedded.add(definition))
    return { type: 'paragraph', children: [{ type: 'text', value: `${nonce}${blocks.length - 1}` }] }
  })
  // The writer keeps a definition nothing refers to, so one only the HTML used is left out.
  const readers = children.filter((child) => child.type !== 'link_reference_definition' && child.type !== 'abbreviation_def')
  const referenced = new Set(embedded.size ? definitionsOf(readers) : [])
  const remaining = children.filter((child) => !embedded.has(child) || referenced.has(child))
  const result = registry.write('markdown', { ...tree, children: remaining }, options.markdownOptions)
  const targets = writtenFragments(registry, { ...tree, children: remaining }, [...fragments], compareMarkdown, nonce)
  const html = blocks.map((one) => registry.write('html', targets.size ? rewriteTargets(one, (href) => targets.get(href) ?? href) : one, htmlOptions))
  results.push(...html, result)
  return (mdx ? mdx(result.output) : result.output).replace(new RegExp(`^${nonce}(\\d+)$`, 'gm'), (_, index) => embedHtml(html[Number(index)].output.trim(), format))
}

/** Maps `#` destinations as the Markdown writer does for the headings of `tree`: from Carve's ids to those of Docusaurus. */
function writtenFragments(registry, tree, fragments, markdownOptions, nonce) {
  if (!fragments.length) return new Map()
  // The links come first, because the writer puts footnotes last.
  const links = { type: 'paragraph', children: [{ type: 'text', value: nonce }, ...fragments.map((href) => ({ type: 'link', href, children: [] }))] }
  const { output } = registry.write('markdown', { ...tree, children: [links, ...tree.children] }, { ...markdownOptions, profile: undefined })
  const written = [...output.split('\n', 1)[0].matchAll(/\[\]\((#[^()]*)\)/g)].map((match) => match[1])
  return new Map(written.length === fragments.length ? fragments.map((href, index) => [href, written[index]]) : [])
}

/** The distinct `#` link destinations in a block that leave its `html`, but for those Markdown has to escape. */
function outerFragments(tree, html) {
  const found = new Set()
  const ids = new Set(Array.from(html.matchAll(/ id="([^"]*)"/g), (match) => `#${match[1]}`))
  rewriteTargets(tree, (href, type) => {
    if (type === 'link' && /^#[^\\()<>|&"\s]+$/.test(href) && !ids.has(href)) found.add(href)
    return href
  })
  return [...found]
}

/** Finds the document's definitions a block refers to, directly or through a footnote. */
function definitionLookup(children) {
  const definitions = new Map()
  const idOf = (node) => JSON.stringify([node.namespace, node.key])
  for (const child of children) {
    if ((child.type === 'link_reference_definition' || NOTE_TYPES.has(child.type)) && !definitions.has(idOf(child))) definitions.set(idOf(child), child)
  }
  return (block) => {
    const found = new Set()
    const visit = (node) => {
      if (!node || typeof node !== 'object') return
      const definition = node.key === undefined ? undefined : definitions.get(idOf(node))
      if (definition) found.add(definition)
      for (const [key, value] of Object.entries(node)) if (key !== 'pos' && key !== 'attrs') visit(value)
    }
    visit(block)
    // The set grows while its footnotes are read.
    for (const definition of found) visit(definition.children)
    return [...found]
  }
}

const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i

function keepReason(block) {
  let reason = null
  const visit = (node) => {
    if (reason || !node || typeof node !== 'object') return
    if (node.type === 'footnote_ref' || node.type === 'inline_footnote') reason = { rule: 'html-block-footnote', what: 'a footnote reference' }
    else if ((node.type === 'link' && !ABSOLUTE.test(node.href ?? '')) || (node.type === 'image' && !ABSOLUTE.test(node.src ?? ''))) {
      reason = { rule: 'html-block-relative-link', what: `a site-relative ${node.type}` }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object' && value !== node.pos && value !== node.attrs) visit(value)
    }
  }
  visit(block)
  return reason
}

/** An HTML block the docs plugin passes through unchanged. */
export function embedHtml(html, format) {
  // MDX reads raw HTML as JSX, which most real HTML is not.
  if (format === 'mdx') return `<div className="carve-html" dangerouslySetInnerHTML={{ __html: ${JSON.stringify(html)} }} />`
  // A blank line ends a CommonMark HTML block, so the block stays on one line.
  return `<div class="carve-html">${html.replace(/\n/g, '&#10;')}</div>`
}

/** A copy of `node` with every link and image destination passed through `rewrite`. */
function rewriteTargets(node, rewrite) {
  if (Array.isArray(node)) return node.map((item) => rewriteTargets(item, rewrite))
  if (!node || typeof node !== 'object') return node
  const copy = {}
  for (const [key, value] of Object.entries(node)) copy[key] = key === 'pos' || key === 'attrs' ? value : rewriteTargets(value, rewrite)
  if ((node.type === 'link' || node.type === 'link_reference_definition') && typeof node.href === 'string') copy.href = rewrite(node.href, node.type)
  if (node.type === 'image' && typeof node.src === 'string') copy.src = rewrite(node.src, node.type)
  return copy
}

/**
 * Maps a destination written in the page `file` to one that works from its mirror `outputFile`:
 * a `.crv` page becomes its `.md` mirror, and a file outside the docs is reached from there.
 */
function targetRewriter({ source, file, outputFile, carveFiles }) {
  const directory = path.dirname(file)
  return (target, type) => {
    const [, pathname, suffix] = /^([^?#]*)([^]*)$/.exec(target)
    if (!pathname || ABSOLUTE.test(target)) return target
    let decoded
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      return target
    }
    const encode = (from, to) => path.relative(from, to).split(path.sep).map(encodeURIComponent).join('/')
    const mirrored = (from, page) => `${encode(from, page).slice(0, -4)}.md${suffix}`
    if (decoded.endsWith('/')) return target
    const rooted = path.join(source, decoded)
    if (decoded.startsWith('/')) return carveFiles.has(rooted) ? `/${mirrored(source, rooted)}` : target
    const resolved = path.join(directory, decoded)
    // Docusaurus also looks up a bare path from the docs root, so an explicit one must stay explicit.
    const explicit = /^\.\.?\//.test(decoded)
    const local = (link) => explicit && !link.startsWith('../') ? `./${link}` : link
    if (carveFiles.has(resolved)) return local(mirrored(directory, resolved))
    if (!explicit && carveFiles.has(rooted)) return `/${mirrored(source, rooted)}`
    const markdown = /\.mdx?$/i.test(decoded)
    // A path that leaves the docs and comes back names a directory the mirror does not have.
    const returns = !path.relative(source, resolved).startsWith(`..${path.sep}`) && path.relative(directory, resolved) !== path.normalize(decoded)
    const page = resolved.replace(/\.md$/, '.crv')
    if (returns && page !== resolved && carveFiles.has(page)) return local(mirrored(directory, page))
    // Docusaurus takes other links for a file only with an extension that is not .html; an image is always one.
    if (type !== 'image' && !markdown && (!path.extname(decoded) || decoded.endsWith('.html'))) return target
    if (!isFile(resolved)) return target
    if (!path.relative(source, resolved).startsWith(`..${path.sep}`)) {
      return returns ? local(encode(directory, resolved)) + suffix : target
    }
    return markdown ? target : encode(path.dirname(outputFile), resolved) + suffix
  }
}

/**
 * A remark plugin for the ordinary pages, which are copied unchanged: images and links to files outside the docs
 * are found from the page's source, not from its copy in the mirror. `isCarve` tells the pages Carve wrote.
 */
export function sourceTargets({ source, output, isCarve }) {
  return () => (tree, page) => {
    const relative = path.relative(output, page.path)
    if (relative.startsWith('..') || path.isAbsolute(relative) || isCarve(posixPath(relative))) return
    const rewrite = targetRewriter({ source, file: path.join(source, relative), outputFile: page.path, carveFiles: new Set() })
    const visit = (node) => {
      if (node.url && (node.type === 'image' || node.type === 'link')) node.url = rewrite(node.url, node.type)
      node.children?.forEach(visit)
    }
    visit(tree)
  }
}

function isFile(file) {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map(async (entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? walk(file) : [file]
  }))).flat()
}

/** One line per warning: message, rule, then where, relative to `base` when given. */
export function formatWarning(warning, base) {
  const rule = warning.rule ? ` [${warning.rule}]` : ''
  const file = warning.file ? (base ? path.relative(base, warning.file) : warning.file) : ''
  const at = warning.line ? `${file ? `${file}, ` : ''}line ${warning.line}, column ${warning.column}` : file
  return `${warning.message}${rule}${at ? ` (${at})` : ''}`
}

/** Create a private Markdown mirror consumed by Docusaurus' official docs plugin. */
export async function prepareDocs(sourceDir, outputDir, options = {}) {
  const source = path.resolve(sourceDir)
  const output = path.resolve(outputDir)
  if (!(await stat(source)).isDirectory()) throw new Error(`Carve docs path is not a directory: ${source}`)
  await rm(output, { recursive: true, force: true })
  await mkdir(path.dirname(output), { recursive: true })
  await cp(source, output, { recursive: true })

  const files = await walk(output)
  const carveFiles = files.filter((file) => file.endsWith('.crv'))
  const carveSources = new Set(carveFiles.map((file) => path.join(source, path.relative(output, file))))
  /** Each mirror page and its Carve source, both relative to the docs. */
  const pages = new Map()
  const warnings = []
  const includes = new Set()
  for (const file of carveFiles) {
    const markdownFile = file.slice(0, -4) + '.md'
    if (files.includes(markdownFile)) {
      throw new Error(`Both ${path.relative(output, file)} and ${path.relative(output, markdownFile)} map to the same Docusaurus document`)
    }
    const relative = path.relative(output, file)
    const sourceFile = path.join(source, relative)
    const converted = await convertCarve(await readFile(sourceFile, 'utf8'), {
      ...options,
      sourcePath: sourceFile,
      includeRoot: options.includeRoot ?? source,
      rewriteTarget: targetRewriter({ source, file: sourceFile, outputFile: markdownFile, carveFiles: carveSources }),
      onWarnings(items) { warnings.push(...items) },
      onIncludes(items) { items.forEach((item) => includes.add(item)) },
    })
    await writeFile(markdownFile, converted)
    await rm(file)
    pages.set(posixPath(path.relative(output, markdownFile)), posixPath(relative))
  }
  return { source, output, converted: carveFiles.length, warnings, pages, includes: [...includes] }
}
