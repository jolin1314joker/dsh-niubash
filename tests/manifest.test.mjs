import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')

function readJson(rel) {
  return JSON.parse(readFileSync(join(root, rel), 'utf8'))
}

test('package.json and dsh.plugin.json align on v0.3.1, marketplace schema, and minimal tool contribution', () => {
  const pkg = readJson('package.json')
  const manifest = readJson('dsh.plugin.json')

  assert.equal(pkg.name, 'dsh-niubash')
  assert.equal(pkg.version, '0.3.1')
  assert.equal(pkg.version, manifest.version)
  assert.equal(pkg.icon, './assets/logo.svg')
  assert.equal(manifest.icon, './assets/logo.svg')
  assert.equal(existsSync(join(root, pkg.icon)), true)
  assert.equal(pkg.dsh.id, 'dsh-niubash')
  assert.equal(pkg.dsh.version, pkg.version)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.equal(pkg.dsh.compatibility.dsh, '>=0.2.2-rc.1')
  assert.deepEqual(manifest.contributes.tools, ['bash'])
  assert.deepEqual(manifest.contributes.skills, [])
})

test('cordis.patch.yml is purely additive (does not disable or override official rows)', () => {
  const raw = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  const activeLines = raw
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n')
  assert.match(activeLines, /- insert:/)
  assert.match(activeLines, /id:\s*dsh-niubash/)
  assert.match(activeLines, /name:\s*dsh-niubash/)
  assert.doesNotMatch(activeLines, /pwsh-sandbox/)
  assert.doesNotMatch(activeLines, /disabled:\s*true/)
})

test('locale zh.json and en.json declare identical config keys including promptInstallDeps', () => {
  const zh = readJson('locale/zh.json')
  const en = readJson('locale/en.json')

  assert.deepEqual(Object.keys(zh.config).sort(), Object.keys(en.config).sort())
  assert.ok('promptInstallDeps' in zh.config)
  assert.equal('autoInstallDeps' in zh.config, false)
})

test('README uses standard MIT license (no MITNC boycott block)', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  assert.match(readme, /License-MIT-/)
  assert.doesNotMatch(readme, /MITNC/)
  assert.doesNotMatch(readme, /Boycott/i)
})
