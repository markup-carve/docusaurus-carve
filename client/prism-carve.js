// Registers the Carve grammar on the Prism instance Docusaurus highlights with,
// so `carve` and `crv` fences are colored. The grammar reads a global Prism.
const { Prism } = require('prism-react-renderer')

const previous = globalThis.Prism
globalThis.Prism = Prism
require('@markup-carve/carve-grammars/prism/carve.js')
globalThis.Prism = previous

// prism-react-renderer themes color a token only by a type they list. These are
// listed types, put before a token's own so that a theme's own color still wins.
const SUBSTITUTES = {
  title: ['tag'],
  'definition-term': ['tag'],
  caption: ['comment'],
  bold: ['constant'],
  italic: ['keyword'],
  'bold-italic': ['constant', 'keyword'],
  underline: ['inserted'],
  highlight: ['number', 'selector'],
  code: ['string'],
  symbol: ['constant'],
  escape: ['constant'],
  id: ['function'],
  error: ['deleted'],
  // The gruvbox themes list no `punctuation`, and only they list `delimiter`.
  bullet: ['delimiter', 'punctuation'],
  list: ['delimiter'],
  'thematic-break': ['delimiter'],
  'table-boundary': ['comment'],
  'table-header': ['function'],
  'table-alignment': ['constant'],
  'table-span': ['tag'],
  'table-continuation-marker': ['inserted'],
  'attr-value': ['string'],
  'class-name': ['tag'],
  url: ['constant'],
  property: ['function'],
  atrule: ['function'],
}

// Docusaurus compiles array spread to concat(), so only arrays may be spread here.
function addThemeAliases(tokens) {
  for (const token of tokens) {
    if (typeof token === 'string') continue
    const names = [token.type].concat(token.alias || [])
    // The type outranks its aliases: a caption is also a title.
    const substitutes = names.slice().reverse().flatMap((name) => SUBSTITUTES[name] || [])
    if (substitutes.length) token.alias = substitutes.concat(names)
    if (typeof token.content !== 'string') addThemeAliases([].concat(token.content))
  }
}

Prism.hooks.add('after-tokenize', (env) => {
  if (env.language === 'carve' || env.language === 'crv') addThemeAliases(env.tokens)
})
