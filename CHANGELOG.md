# Changelog

## [Unreleased]

## [0.2.3] - 2026-12-31

Carve pages reach Docusaurus as written: links, images, options and frontmatter arrive intact, and Carve code samples take their colors from the site's code theme.

### Breaking

- The package requires Node.js 20.19 or later, up from 20.0, because Carve 0.2.4 needs it. Update Node.js before you update the package (#90).

### Fixes

- With the default MDX format, valid pages keep their content and compile. This covers pages that open with `***`, mail addresses and URLs in plain text, line breaks in table cells, and paragraphs that start with `import` or `export` (#76).
- `carveOptions` that only the HTML renderer has, such as `rawHtml` and `labels`, no longer stop the build. Registered `extensions` reach the writers, and with `htmlBlocks`, `strictLosses` counts only the losses of the written page (#77).
- A page's own `mdx.format` frontmatter is honored, and quoted frontmatter values such as `title: "2025-01-02"` stay strings (#77, #87).
- With `htmlBlocks`, a block gets only the footnotes, links and abbreviations it uses, and its links to headings use the ids Docusaurus gives them (#78, #87).
- Links between `.crv` pages work with a query, a fragment, encoded characters, from the docs root, and when the path leaves the docs directory and comes back. Images and linked files outside the docs directory are found from every page, and edit links open the source file (#79, #87, #90).
- `exclude` patterns and `!` patterns in `include` may name a page as `.crv`. Such a page was published before; it is now left out. An `include` pattern that names a page only as `.crv` stops the build with a message; write it as `.md` (#80, #87).
- `docusaurus start` refreshes the pages when any file in the docs directory or an included file outside it changes, and no longer watches its own output (#87).
- Warnings name the right column in files with a byte order mark or characters such as emoji, and the count of unreported losses no longer includes ones already printed (#87).
- Headings, bold, italic, captions, terms, inline code and table marks in `carve` and `crv` code samples get a color from the prism-react-renderer theme instead of looking like plain text. So do list markers and breaks in the gruvbox themes (#88, #90).

### Improvements

- Docusaurus Carve is built on Carve 0.2.4 and carve-grammars 0.2.10. A page expands at most 1,000 includes; further ones are reported as `include-budget` (#91).
- Pages with thousands of warnings build much faster, because each file is read once for its positions (#87).
- The npm package contains the guide that its README links to (#79).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.2.2...0.2.3

## [0.2.2] - 2026-12-19

Docusaurus Carve is built on Carve 0.2.3 and carve-grammars 0.2.9 (#71, #74).

### Improvements

- Prism highlighting uses carve-grammars 0.2.9, which colors fence and div attribute blocks and follows Carve 0.2.3 (#74).
- `lint.rules` turns single lint rules on or off by id (`'on'` or `'off'`). Carve 0.2.3 turns eight style rules off by default, so `lint: true` prints fewer findings; `rules` turns them back on. A rule turned on is printed even when its findings are hints. `enabledRules` keeps working (#72).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.2.1...0.2.2

## [0.2.1] - 2026-12-15

Docusaurus Carve is built on Carve 0.2.2 and highlights code with carve-grammars 0.2.5 (#70).

### Fixes

- Pages build again with the published engine, including pages that mix Markdown and HTML blocks (#69).

### Improvements

- Carve code fences use the updated Prism grammar (#66, #69, #70).
- The README adds package and CI status badges and drops the separate license section (#67, #68).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.2.0...0.2.1

## [0.2.0] - 2026-12-04

Runs on the Carve 0.2 engine.

### Breaking

- `carveOptions` take Carve 0.2 option names: `extensions` and `headingIds` go to the parse, the rest to the writers (`allowRawHtml` is now `rawHtml`, off by default) (#44, #45).
- The mirror needs the Carve 0.2 Markdown writer (markup-carve/carve-js#5076); an engine without it makes conversion fail with `MarkdownWriterUnavailableError` (`writer-unavailable`).
- Include problems are reported as `include-not-found`, `include-outside-root` or `include-unreadable`, and unclosed frontmatter as the engine's `unclosed-frontmatter`.
- Warning lines follow Carve 0.2 positions: a block with an attribute line starts at that line.

### Fixes

- A page with more than 100 failing includes ends its warnings with the count of the ones the engine left out (#50).
- Page frontmatter is read only from line 1; a later `---yaml` block stays page content (#61).

### Improvements

- Pages render the late Carve 0.2 syntax: leaf extension lines (`::youtube[ID]`), glued div names (`:::note`) and snippets (#61).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.1.6...0.2.0


## [0.1.6] - 2026-11-12

Pages build again with Docusaurus' default MDX format when they hold autolinks, braces or math.

### Fixes

- With the default `mdx` format the mirror is valid MDX: autolinks become links, and `{` and `<` in text are escaped, so `docusaurus build` no longer fails and math keeps its braces (#41).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.1.5...0.1.6

## [0.1.5] - 2026-11-12

Requires the Carve engine 0.1.17. Lint gains hint and opt-in rule controls, and frontmatter is written once.

### Breaking

- Require `@markup-carve/carve` 0.1.17 (#38, #40).
- Lint rule `a11y/heading-jump` is no longer an alias; use `heading-level-skip`. The engine now reports the old `|=>` cell alignment as `deprecated-cell-alignment` (write `|={>}`).

### Fixes

- A page's frontmatter reaches Docusaurus once instead of twice; empty frontmatter is `{}`, and frontmatter that is not a mapping fails with the file named (#37).
- A loss in an included file names that file (#38).

### Improvements

- Lint hints are skipped unless `lint: { hints: true }`; `lint: { enabledRules: [...] }` turns on opt-in rules (#38).
- A first-line `---` with no closer is reported as `frontmatter-unclosed`, since it now claims the whole file (#38).
- Prism highlighting of `carve` fences follows carve-grammars 0.1.23, and rendering is faster with carve-js 0.1.17 (#40).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.1.4...0.1.5

## [0.1.4] - 2026-10-24

Carve fences follow the current grammar. Rendering and Markdown loss warnings follow the published Carve engine.

### Fixes

- Definition list and fence highlighting follows carve-grammars 0.1.20 (#30, #34).
- Table spans, wrapped attributes, and continuation markers follow the Carve 0.1.12 rulings; Markdown export warns about container, caption, attribute, and escaped HTML losses (#34).

**Full Changelog**: https://github.com/markup-carve/docusaurus-carve/compare/0.1.3...0.1.4

## [0.1.3] - 2026-10-23

### Added

- Markdown export losses are reported during the build, with the rule id, file,
  line and column. Include warnings use the same format (#25).
- `lint: true` prints the engine's lint findings during prepare, including
  findings in included files (#25).
- `carve` and `crv` fences are highlighted with the Carve Prism grammar from
  `@markup-carve/carve-grammars`; `prism: false` turns it off (#25).
- An include directive can take one named region of a file, either Carve
  content or a source file included as a code block (#25).
- `htmlBlocks: true` renders the blocks Markdown cannot carry (a div with a
  class, a captioned figure, an admonition) as HTML and keeps the rest,
  headings included, as Markdown. Off by default (#27).

### Changed

- Requires `@markup-carve/carve` 0.1.13 or later (#25).

## [0.1.2] - 2026-10-08

### Fixed

- The published bundle resolves its dependencies instead of inlining them. Only
  `@docusaurus/plugin-content-docs` was external, so the whole Carve engine,
  `smol-toml` and `yaml` were bundled into `dist/index.cjs` and frozen at
  publish time: a site rendered through that copy rather than the engine in its
  own `node_modules`, while npm installed a second, unused one alongside it. The
  published 0.1.1 bundle predates the render-loss work entirely, so no engine
  release since could reach a consumer without a release here. The tarball goes
  from 2.4 MB to 7.5 KB, and a packaging test reads the built artifact (#18).

### Changed

- Tested against `@markup-carve/carve` 0.1.10. The declared range `^0.1.7`
  already resolved it, but the committed lockfile held 0.1.7, so CI had never
  run the engine a consumer installs (#18).

## 0.1.1

- `{{ path }}` include directives now expand, resolved relative to each document
  and contained to the docs directory. `includes: false` leaves them literal,
  and `includeRoot` sets another absolute containment root (#8, #10).
- Requires `@markup-carve/carve` 0.1.7 (`^0.1.7`), the first release carrying
  contained include expansion (#12).

## 0.1.0

- Initial Docusaurus 3 docs integration with mixed Carve/Markdown support.
- `exports` names `./package.json`, so
  `require('@markup-carve/docusaurus-carve/package.json')` reads the installed
  version back (markup-carve/carve#1484).
