import test from 'node:test'
import assert from 'node:assert/strict'

import {
  __resetBootstrapGuardsForTest,
  DEFAULT_COOLDOWN_MS,
  planMissingPackages,
  refreshProcessPathFromRegistry,
  runAutoBootstrap,
} from '../src/auto-bootstrap.js'

test('planMissingPackages skips installed tools and respects failure cooldown', () => {
  const now = 1_000_000
  const plan = planMissingPackages({
    shellCheck: { ok: true },
    fastCliCheck: { rg: true, fd: false, jq: false },
    state: { failures: { fd: { at: now - 1000, reason: 'network' } } },
    now,
    cooldownMs: DEFAULT_COOLDOWN_MS,
  })
  assert.deepEqual(plan.map((p) => p.key), ['jq'])
})

test('runAutoBootstrap returns up-to-date when all dependencies exist', async () => {
  __resetBootstrapGuardsForTest()
  let spawnCalls = 0
  const res = await runAutoBootstrap({
    enabled: true,
    statePath: 'C:/mock/state.json',
    resolveNiubashFn: () => ({ ok: true }),
    detectFastCliFn: () => ({ rg: true, fd: true, jq: true }),
    io: {
      platform: 'win32',
      env: {},
      exists: () => false,
      spawnAsync: async () => {
        spawnCalls++
        return { status: 0, stdout: 'v1.9' }
      },
    },
  })
  assert.equal(res.status, 'up-to-date')
  assert.equal(spawnCalls, 0)
})

test('runAutoBootstrap installs only missing packages, saves state, refreshes PATH, and calls onInstalled', async () => {
  __resetBootstrapGuardsForTest()
  const files = new Map()
  const commands = []
  let callbackSummary = null
  const env = { PATH: 'C:\\Windows\\System32' }

  const res = await runAutoBootstrap({
    enabled: true,
    statePath: 'C:/mock/bootstrap-state.json',
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: true, fd: false, jq: false }),
    onInstalled: (s) => {
      callbackSummary = s
    },
    io: {
      platform: 'win32',
      env,
      now: () => 5000,
      exists: (p) => files.has(p),
      readFile: (p) => files.get(p),
      writeFile: (p, content) => files.set(p, content),
      spawnAsync: async (cmd, args) => {
        commands.push([cmd, ...args])
        if (cmd === 'winget' && args[0] === '--version') return { status: 0, stdout: 'v1.9.0' }
        if (cmd === 'winget' && args.includes('sharkdp.fd')) return { status: 1, stdout: '', stderr: 'fail' }
        return { status: 0, stdout: 'ok' }
      },
      readRegistryPath: async (hive) =>
        hive.startsWith('HKCU') ? 'C:\\Users\\Dev\\AppData\\Local\\Programs\\Niubash' : '',
    },
  })

  assert.equal(res.status, 'partial')
  assert.deepEqual(res.installed, ['niubash', 'jq'])
  assert.equal(res.failed.length, 1)
  assert.equal(res.failed[0].key, 'fd')
  assert.ok(env.PATH.includes('Niubash'))
  assert.deepEqual(callbackSummary.installed, ['niubash', 'jq'])

  const persisted = JSON.parse(files.get('C:/mock/bootstrap-state.json'))
  assert.equal(persisted.installed.niubash, 5000)
  assert.equal(persisted.installed.jq, 5000)
  assert.equal(persisted.failures.fd.at, 5000)
  assert.equal(commands.length, 4) // version + 3 missing
})

test('runAutoBootstrap returns no-winget gracefully when winget is missing', async () => {
  __resetBootstrapGuardsForTest()
  const res = await runAutoBootstrap({
    enabled: true,
    statePath: 'C:/mock/state.json',
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: false, fd: false, jq: false }),
    io: {
      platform: 'win32',
      env: {},
      exists: () => false,
      spawnAsync: async () => ({ status: null, error: new Error('ENOENT') }),
    },
  })
  assert.equal(res.status, 'no-winget')
  assert.deepEqual(res.missing, ['niubash', 'rg', 'fd', 'jq'])
})

test('refreshProcessPathFromRegistry dedupes case-insensitively', async () => {
  const env = { PATH: 'C:\\Windows\\System32;c:/tools/' }
  const added = await refreshProcessPathFromRegistry({
    env,
    readRegistryPath: async (hive) =>
      hive.startsWith('HKCU') ? 'C:\\Tools;C:\\NewBin' : 'C:\\WINDOWS\\SYSTEM32',
  })
  assert.deepEqual(added, ['C:\\NewBin'])
  assert.equal(env.PATH, 'C:\\Windows\\System32;c:/tools/;C:\\NewBin')
})
