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

const constructs = readFileSync(new URL('./fixtures/highlight-constructs.txt', import.meta.url), 'utf8').trimEnd().split('\n~~\n')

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
const isPlain = (style, themeName) => Object.entries(style).every(([key, value]) => themes[themeName].plain[key] === value)

const BODY = 'body text of a container'
const LITERAL = 'the engine renders it as literal text'
const THEME = 'the theme leaves this type plain in every language'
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
  punctuation: THEME,
  operator: THEME,
  number: THEME,
}

test('every token of a carve fence has a style in the prism-react-renderer themes', () => {
  const seen = new Set()
  const missing = new Set()
  for (const theme of themed) {
    for (const code of constructs) {
      for (const { text, types, style } of runs(code, theme)) {
        if (!isPlain(style, theme)) continue
        const type = types.at(-1)
        seen.add(type)
        if (!Object.hasOwn(PLAIN, type)) missing.add(`${theme}: ${types.join(' ')} ${JSON.stringify(text)}`)
      }
    }
  }
  assert.deepEqual([...missing], [])
  assert.deepEqual(Object.keys(PLAIN).filter((type) => !seen.has(type)), [], 'a type on the plain list is colored or gone')
})

test('markup with types no theme lists takes a color the theme does list', () => {
  const colored = [
    ['= Title', ' Title'], ['a *strong* b', '*strong*'], ['a /emph/ b', '/emph/'], ['a `code` b', '`code`'],
    ['![a](b.png)\n^ Caption', ' Caption'], [':: Term\n: Desc', ' Term'], ['a[^n]', '[^n]'], ['a. x\nb. y', 'a.'],
    ['|= H |\n| a |', '|'], ['|= H |\n| a |', '='], ['| a | < |', ' <'], ['| a |\n+ | b |', '+'],
  ]
  for (const theme of ['palenight', 'github', 'dracula']) {
    for (const [code, text] of colored) {
      const run = runs(code, theme).find((item) => item.text === text)
      assert.ok(run, `${JSON.stringify(text)} is not a token of ${JSON.stringify(code)}`)
      assert.ok(!isPlain(run.style, theme), `${theme} leaves ${JSON.stringify(text)} plain in ${JSON.stringify(code)}`)
    }
  }
})

test('a theme that lists a type keeps its own color for it', () => {
  const own = (theme, type) => themes[theme].styles.findLast((entry) => entry.types.includes(type)).style.color
  const color = (theme, code, text) => runs(code, theme).find((item) => item.text === text).style.color
  assert.equal(color('palenight', '```js\na\n```', 'js'), own('palenight', 'class-name'))
  assert.equal(color('palenight', '[a](/u)', '/u'), own('palenight', 'url'))
  assert.equal(color('github', '---yaml\nk: v\n---', 'k'), own('github', 'atrule'))
})

test('the aliases reach crv fences and no other language', () => {
  assert.deepEqual(runs('= T', 'github', 'crv'), runs('= T', 'github'))
  const { alias } = Prism.languages.carve.title ?? {}
  assert.ok(![].concat(alias ?? []).includes('tag'), 'the shared grammar was changed')
  for (const { types } of runs('# Title *b*', 'github', 'markdown')) assert.ok(!types.includes('tag'))
})
