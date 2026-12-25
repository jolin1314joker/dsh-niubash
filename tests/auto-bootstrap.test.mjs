import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createDepsInstaller,
  refreshProcessPathFromRegistry,
} from '../src/auto-bootstrap.js'

test('getStatus reports missing vs installed items without spawning winget install', async () => {
  const spawned = []
  const installer = createDepsInstaller({
    isPromptEnabled: () => true,
    resolveNiubashFn: () => ({ ok: true }),
    detectFastCliFn: () => ({ rg: true, fd: false, jq: false }),
    io: {
      platform: 'win32',
      env: {},
      exists: () => false,
      spawnAsync: async (cmd, args) => {
        spawned.push([cmd, ...args])
        if (cmd === 'winget' && args[0] === '--version') return { status: 0, stdout: 'v1.9.0' }
        return { status: 0, stdout: '' }
      },
    },
  })

  const snap = await installer.getStatus()
  assert.equal(snap.platform, 'win32')
  assert.equal(snap.promptEnabled, true)
  assert.equal(snap.wingetAvailable, true)
  assert.equal(snap.state, 'idle')
  assert.equal(snap.allInstalled, false)
  assert.equal(snap.missingCount, 2)
  assert.deepEqual(
    snap.items.map((i) => ({ key: i.key, status: i.status })),
    [
      { key: 'niubash', status: 'installed' },
      { key: 'rg', status: 'installed' },
      { key: 'fd', status: 'missing' },
      { key: 'jq', status: 'missing' },
    ],
  )
  assert.equal(spawned.filter((c) => c.includes('install')).length, 0)
})

test('startInstall transitions to completed, updates progress, refreshes PATH, and sets needsRestart', async () => {
  const env = { PATH: 'C:\\Windows\\System32' }
  let callbackSummary = null
  const installer = createDepsInstaller({
    isPromptEnabled: () => true,
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: true, fd: false, jq: true }),
    onInstalled: (s) => {
      callbackSummary = s
    },
    io: {
      platform: 'win32',
      env,
      exists: () => false,
      spawnAsync: async (cmd, args) => {
        if (cmd === 'winget' && args[0] === '--version') return { status: 0, stdout: 'v1.9.0' }
        return { status: 0, stdout: 'ok' }
      },
      readRegistryPath: async (hive) =>
        hive.startsWith('HKCU') ? 'C:\\Users\\Dev\\AppData\\Local\\Programs\\Niubash' : '',
    },
  })

  const initial = await installer.startInstall()
  assert.equal(initial.state, 'installing')
  assert.equal(initial.progress.total, 2)

  await installer.waitForIdle()
  const finalSnap = await installer.getStatus()
  assert.equal(finalSnap.state, 'completed')
  assert.equal(finalSnap.allInstalled, true)
  assert.equal(finalSnap.needsRestart, true)
  assert.equal(finalSnap.progress.done, 2)
  assert.equal(finalSnap.progress.percent, 100)
  assert.ok(env.PATH.includes('Niubash'))
  assert.deepEqual(callbackSummary.installed, ['niubash', 'fd'])
})

test('partial failure allows retryFailedOnly to reach completed', async () => {
  let failFd = true
  const attemptedIds = []
  const installer = createDepsInstaller({
    isPromptEnabled: () => true,
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: true, fd: false, jq: true }),
    io: {
      platform: 'win32',
      env: { PATH: '' },
      exists: () => false,
      spawnAsync: async (cmd, args) => {
        if (cmd === 'winget' && args[0] === '--version') return { status: 0, stdout: 'v1.9.0' }
        const idIdx = args.indexOf('--id')
        const id = idIdx >= 0 ? args[idIdx + 1] : ''
        attemptedIds.push(id)
        if (id === 'sharkdp.fd' && failFd) {
          return { status: 1, stdout: '', stderr: 'network timeout' }
        }
        return { status: 0, stdout: 'ok' }
      },
      readRegistryPath: async () => '',
    },
  })

  await installer.startInstall()
  await installer.waitForIdle()
  const afterFirst = await installer.getStatus()
  assert.equal(afterFirst.state, 'partial')
  assert.equal(afterFirst.items.find((i) => i.key === 'niubash').status, 'done')
  assert.equal(afterFirst.items.find((i) => i.key === 'fd').status, 'failed')

  attemptedIds.length = 0
  failFd = false
  await installer.startInstall({ retryFailedOnly: true })
  await installer.waitForIdle()
  const afterRetry = await installer.getStatus()
  assert.deepEqual(attemptedIds, ['sharkdp.fd'])
  assert.equal(afterRetry.state, 'completed')
  assert.equal(afterRetry.allInstalled, true)
})

test('startInstall handles missing winget cleanly', async () => {
  const installer = createDepsInstaller({
    isPromptEnabled: () => true,
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: false, fd: false, jq: false }),
    io: {
      platform: 'win32',
      env: {},
      exists: () => false,
      spawnAsync: async () => ({ status: null, error: new Error('ENOENT') }),
    },
  })

  const snap = await installer.startInstall()
  assert.equal(snap.wingetAvailable, false)
  assert.equal(snap.state, 'failed')
  assert.equal(snap.missingCount, 4)
})

test('startInstall omits unsupported --disable-interactivity flag and treats already-installed exit code as done', async () => {
  const seenArgs = []
  const installer = createDepsInstaller({
    isPromptEnabled: () => true,
    resolveNiubashFn: () => ({ ok: false }),
    detectFastCliFn: () => ({ rg: true, fd: false, jq: true }),
    io: {
      platform: 'win32',
      env: { PATH: '' },
      exists: () => false,
      spawnAsync: async (cmd, args) => {
        if (cmd === 'winget' && args[0] === '--version') return { status: 0, stdout: 'v1.2.10691' }
        seenArgs.push(args)
        if (args.includes('sharkdp.fd')) return { status: 2316632107, stdout: '', stderr: '' }
        return { status: 0, stdout: 'ok' }
      },
      readRegistryPath: async () => '',
    },
  })

  await installer.startInstall()
  await installer.waitForIdle()
  const finalSnap = await installer.getStatus()
  assert.equal(finalSnap.state, 'completed')
  for (const args of seenArgs) {
    assert.equal(args.includes('--disable-interactivity'), false)
    assert.equal(args.includes('--exact'), true)
    assert.equal(args.includes('--id'), true)
    assert.equal(args.includes('--accept-package-agreements'), true)
    assert.equal(args.includes('--accept-source-agreements'), true)
    assert.equal(args.includes('--silent'), true)
  }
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
