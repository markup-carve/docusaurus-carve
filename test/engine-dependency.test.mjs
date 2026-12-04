import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// A `github:` or `git+` specifier installs fine here and breaks a consumer:
// npm hands them a spec that needs git and a build step, and nothing else in
// the suite reads the declared form. It was reintroduced by #8.
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))

test('the declared engine is a registry version or an exact 0.2 development pin', () => {
  const spec =
    manifest.dependencies?.['@markup-carve/carve'] ??
    manifest.devDependencies?.['@markup-carve/carve']

  assert.ok(spec, '@markup-carve/carve is not declared')
  assert.match(spec, /^(?:[\^~]?\d+\.\d+\.\d+|github:markup-carve\/carve-js#[0-9a-f]{40})$/)
})

test('the released Carve packages and lockfile use the 0.2.0 registry artifacts', () => {
  for (const name of ['@markup-carve/carve', '@markup-carve/carve-grammars']) {
    assert.equal(manifest.dependencies?.[name], '0.2.0')
    assert.equal(lock.packages[''].dependencies[name], '0.2.0')
    assert.equal(lock.packages[`node_modules/${name}`].version, '0.2.0')
    assert.match(lock.packages[`node_modules/${name}`].resolved, /^https:\/\/registry\.npmjs\.org\//)
  }
})
