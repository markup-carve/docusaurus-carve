// Registers the Carve grammar on the Prism instance Docusaurus highlights with,
// so `carve` and `crv` fences are colored. The grammar reads a global Prism.
const { Prism } = require('prism-react-renderer')

const previous = globalThis.Prism
globalThis.Prism = Prism
require('@markup-carve/carve-grammars/prism/carve.js')
globalThis.Prism = previous

// prism-react-renderer themes color a token only by a type they list. These are
// types the themes know, added after a token's own so the theme can color it.
const ALIASES = {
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
  list: ['function'],
  'nested-list': ['function'],
  'letter-list-marker': ['function'],
  'plus-attach': ['function'],
  'thematic-break': ['comment'],
  'table-boundary': ['comment'],
  'table-header': ['function'],
  'table-alignment': ['constant'],
  'table-operator': ['constant'],
  'table-span': ['tag'],
  'table-continuation-marker': ['inserted'],
}
// Types some themes do list: the substitute goes first, so their own color wins.
const FALLBACKS = {
  'attr-value': ['string'],
  'class-name': ['tag'],
  url: ['constant'],
  property: ['function'],
  atrule: ['function'],
}

function addThemeAliases(tokens) {
  for (const token of tokens) {
    if (typeof token === 'string') continue
    const names = [...new Set([token.type].concat(token.alias || []))]
    const fallbacks = names.flatMap((name) => FALLBACKS[name] || [])
    const extra = names.flatMap((name) => ALIASES[name] || [])
    if (fallbacks.length) token.alias = [...fallbacks, ...names, ...extra]
    else if (extra.length) token.alias = [...names.slice(1), ...extra]
    if (typeof token.content !== 'string') addThemeAliases([].concat(token.content))
  }
}

Prism.hooks.add('after-tokenize', (env) => {
  if (env.language === 'carve' || env.language === 'crv') addThemeAliases(env.tokens)
})
