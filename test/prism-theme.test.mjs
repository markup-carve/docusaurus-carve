import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { prismClientModule } from '../src/index.mjs'

const require = createRequire(import.meta.url)
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { Highlight, Prism, themes } = require('prism-react-renderer')
require(prismClientModule)

const constructs = readFileSync(new URL('./fixtures/highlight-constructs.txt', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trimEnd().split('\n~~\n')

/** Every visible run of a fence with the types and the inline style Docusaurus gives it. */
function runs(code, themeName, language = 'carve') {
  const found = []
  renderToStaticMarkup(createElement(Highlight, { prism: Prism, theme: themes[themeName], code, language }, ({ tokens, getTokenProps }) => {
    for (const token of tokens.flat()) {
      if (/\S/.test(token.content)) found.push({ text: token.content, types: token.types, style: getTokenProps({ token }).style ?? {} })
    }
    return null
  }))
  return found
}

const themed = ['palenight', 'github', 'dracula', 'vsDark', 'vsLight', 'nightOwl']
const listed = (themeName, type) => themes[themeName].styles.some((entry) => !entry.languages && entry.types.includes(type))
const canonical = (value) => /^#[\da-f]{6}$/i.test(value) ? `rgb(${value.match(/[\da-f]{2}/gi).map((hex) => parseInt(hex, 16)).join(', ')})` : value
const isPlain = (style, themeName) => Object.entries(style).every(([key, value]) => canonical(themes[themeName].plain[key]) === canonical(value))

const BODY = 'body text of a container'
const LITERAL = 'the engine renders it as literal text'
const PLAIN = {
  plain: BODY,
  blockquote: BODY,
  'definition-list': BODY,
  div: BODY,
  table: BODY,
  'table-continuation': BODY,
  'snippet-value': BODY,
  'code-block': 'code without a grammar of its own',
  'front-matter': 'an unquoted value',
  'metadata-block': 'an unquoted value',
  'attributes-unattached': LITERAL,
  'escaped-bracket-literal': LITERAL,
  'glued-delimiter': LITERAL,
  'lazy-line': LITERAL,
  'operator-text': LITERAL,
  'snippet-use-blocks': LITERAL,
}
// Types some themes list with their plain color, or leave out, in every language.
const THEME_PLAIN = ['punctuation', 'operator', 'number', 'symbol', 'variable', 'attr-name']

test('every token of a carve fence has a style in the prism-react-renderer themes', () => {
  const seen = new Set()
  const missing = new Set()
  for (const theme of themed) {
    for (const code of constructs) {
      for (const { text, types, style } of runs(code, theme)) {
        if (!isPlain(style, theme)) continue
        const deciding = types.findLast((type) => listed(theme, type)) ?? types.at(-1)
        seen.add(deciding)
        if (!Object.hasOwn(PLAIN, deciding) && !THEME_PLAIN.includes(deciding)) missing.add(`${theme}: ${types.join(' ')} ${JSON.stringify(text)}`)
      }
    }
  }
  assert.deepEqual([...missing], [])
  assert.deepEqual([...Object.keys(PLAIN), ...THEME_PLAIN].filter((type) => !seen.has(type)), [], 'a type on the plain list is colored or gone')
})

test('markup with types no theme lists takes a color the theme does list', () => {
  const colored = [
    ['= Title', ' Title'], ['a *strong* b', '*strong*'], ['a /emph/ b', '/emph/'], ['a `code` b', '`code`'],
    ['![a](b.png)\n^ Caption', ' Caption'], [':: Term\n: Desc', ' Term'],
    ['|= H |\n| a |', '|'], ['|= H |\n| a |', '='], ['| a | < |', ' <'], ['| a |\n+ | b |', '+'],
  ]
  for (const theme of themed) {
    for (const [code, text] of colored) {
      const run = runs(code, theme).find((item) => item.text === text)
      assert.ok(run, `${JSON.stringify(text)} is not a token of ${JSON.stringify(code)}`)
      assert.ok(!isPlain(run.style, theme), `${theme} leaves ${JSON.stringify(text)} plain in ${JSON.stringify(code)}`)
    }
  }
})

test('list markers and breaks have a color in the gruvbox themes, and in no other theme a new one', () => {
  for (const [code, text] of [['- one', '- '], ['1. two', '1. '], ['a. two', 'a.'], ['***', '***']]) {
    for (const theme of ['gruvboxMaterialDark', 'gruvboxMaterialLight']) {
      const run = runs(code, theme).find((item) => item.text === text)
      assert.ok(run && !isPlain(run.style, theme), `${theme} leaves ${JSON.stringify(text)} plain`)
    }
  }
  assert.deepEqual(Object.keys(themes).filter((theme) => listed(theme, 'delimiter')), ['gruvboxMaterialDark', 'gruvboxMaterialLight'])
})

test('a theme that lists a type keeps its own color for it', () => {
  const own = (theme, type) => themes[theme].styles.findLast((entry) => entry.types.includes(type)).style.color
  const color = (theme, code, text) => runs(code, theme).find((item) => item.text === text).style.color
  assert.equal(color('palenight', '```js\na\n```', 'js'), own('palenight', 'class-name'))
  assert.equal(color('github', '---yaml\nk: v\n---', 'k'), own('github', 'atrule'))
  assert.equal(color('oneDark', 'a[^n] b', '[^n]'), own('oneDark', 'symbol'))
  assert.equal(color('duotoneDark', '- a', '- '), own('duotoneDark', 'punctuation'))
  assert.equal(color('github', '![a](b.png)\n^ Caption', ' Caption'), own('github', 'comment'))
  assert.equal(color('github', 'a. x\nb. y', 'a.'), color('github', '1. x\n2. y', '1. '))
})

test('the client module still works after the loose compile Docusaurus gives browser code', () => {
  const docusaurusBabel = createRequire(require.resolve('@docusaurus/babel'))
  const compiled = docusaurusBabel('@babel/core').transformSync(readFileSync(prismClientModule, 'utf8'), {
    babelrc: false, configFile: false, presets: [[docusaurusBabel.resolve('@babel/preset-env'), { loose: true, targets: 'ie 11' }]],
  }).code
  let hook
  const stubs = { 'prism-react-renderer': { Prism: { hooks: { add: (_name, run) => { hook = run } } } } }
  new Function('require', compiled)((id) => stubs[id] ?? {})
  const tokens = [{ type: 'title', alias: 'important', content: [' T ', { type: 'bold', content: '*b*' }] }]
  hook({ language: 'carve', tokens })
  assert.deepEqual(tokens[0].alias, ['tag', 'title', 'important'])
  assert.deepEqual(tokens[0].content[1].alias, ['constant', 'bold'])
})

test('the aliases reach crv fences and no other language', () => {
  assert.deepEqual(runs('= T', 'github', 'crv'), runs('= T', 'github'))
  const { alias } = Prism.languages.carve.title ?? {}
  assert.ok(![].concat(alias ?? []).includes('tag'), 'the shared grammar was changed')
  for (const { types } of runs('# Title *b*', 'github', 'markdown')) assert.ok(!types.includes('tag'))
})
