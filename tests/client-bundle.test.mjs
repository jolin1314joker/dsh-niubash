import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

test('src/client.js registers via window.__ModuleLoader__.load with no ESM import/export', () => {
  const code = readFileSync(join(root, 'src', 'client.js'), 'utf8')

  // Must be a classic script (no ESM import/export statements)
  assert.doesNotMatch(code, /^\s*(export|import)\s+/m)

  // All API URLs must start with /dsh-niubash/api/
  assert.match(code, /['"]\/dsh-niubash\/api\/pathmap['"]/)
  assert.match(code, /['"]\/dsh-niubash\/api\/deps\/status['"]/)
  assert.match(code, /['"]\/dsh-niubash\/api\/deps\/install['"]/)

  let registered = null
  const mockWindow = {
    __ModuleLoader__: {
      load(entry) {
        registered = entry
      },
    },
  }

  new Function('window', code)(mockWindow)
  assert.ok(registered, 'expected __ModuleLoader__.load to be called')
  assert.equal(registered.id, 'dsh-niubash')
  assert.equal(typeof registered.factory, 'function')

  const exported = registered.factory(() => ({}))
  assert.equal(exported.name, 'dsh-niubash')
  assert.equal(typeof exported.apply, 'function')

  // Dark mode uses CSS custom properties with both prefers-color-scheme and .dn-dark overrides
  assert.match(code, /--dn-surface-bg:/)
  assert.match(code, /\.dn-dark\s*\{/)
  assert.match(code, /@media\s*\(prefers-color-scheme:\s*dark\)/)
})
