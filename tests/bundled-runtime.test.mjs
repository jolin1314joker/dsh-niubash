import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import {
  bundledBinDir,
  bundledNiubashArchive,
  ensureBundledNiubash,
  prependBinDirToPath,
} from '../src/bundled-runtime.js'

test('prependBinDirToPath prepends and deduplicates case-insensitively', () => {
  const env = { PATH: 'C:\\Windows\\System32;c:/vendor/bin/;C:\\Tools' }
  const changed = prependBinDirToPath('C:\\Vendor\\bin', env)
  assert.equal(changed, true)
  assert.equal(env.PATH, 'C:\\Vendor\\bin;C:\\Windows\\System32;C:\\Tools')

  const changedAgain = prependBinDirToPath('C:\\Vendor\\bin', env)
  assert.equal(changedAgain, false)
})

test('ensureBundledNiubash uses fast path when .ready marker and niu.exe exist', () => {
  let tarCalls = 0
  const files = new Set([
    'c:/runtime',
    'c:/runtime/.ready',
    'c:/runtime/niubash',
    'c:/runtime/niubash/niu.exe',
    'c:/runtime/niubash/winuxcmd/usr/bin/winuxcmd.exe',
  ])
  const res = ensureBundledNiubash({
    archivePath: 'c:/vendor/niubash.tar.gz',
    targetDir: 'c:/runtime',
    io: {
      exists: (p) => files.has(String(p).replace(/\\/g, '/').toLowerCase()),
      isDir: (p) => String(p).replace(/\\/g, '/').toLowerCase() === 'c:/runtime/niubash',
      readDir: (p) => (String(p).replace(/\\/g, '/').toLowerCase() === 'c:/runtime' ? ['niubash'] : []),
      runTar: () => {
        tarCalls++
        return { status: 0 }
      },
    },
  })
  assert.equal(res.ok, true)
  assert.equal(res.extracted, false)
  assert.equal(tarCalls, 0)
  assert.equal(res.path, 'c:/runtime/niubash/niu.exe')
  assert.equal(res.root, 'c:/runtime/niubash/winuxcmd')
})

test('ensureBundledNiubash extracts archive via tar and writes .ready marker', () => {
  const files = new Set(['c:/vendor/niubash.tar.gz', 'c:/runtime'])
  let wroteMarker = false
  const tarInvocations = []

  const res = ensureBundledNiubash({
    archivePath: 'c:/vendor/niubash.tar.gz',
    targetDir: 'c:/runtime',
    io: {
      tarBin: 'tar.exe',
      exists: (p) => files.has(String(p).replace(/\\/g, '/').toLowerCase()),
      mkdir: () => {},
      isDir: () => false,
      readDir: () => [],
      writeFile: (p) => {
        if (String(p).endsWith('.ready')) wroteMarker = true
      },
      runTar: (bin, args) => {
        tarInvocations.push([bin, ...args])
        files.add('c:/runtime/niu.exe')
        return { status: 0 }
      },
    },
  })

  assert.equal(res.ok, true)
  assert.equal(res.extracted, true)
  assert.equal(wroteMarker, true)
  assert.deepEqual(tarInvocations, [['tar.exe', '-xzf', 'c:/vendor/niubash.tar.gz', '-C', 'c:/runtime']])
})

test('bundled Windows x64 payloads are staged and under GitHub 50 MB limit', () => {
  const archive = bundledNiubashArchive()
  const binDir = bundledBinDir()
  assert.equal(existsSync(archive), true, `missing ${archive}`)
  assert.ok(statSync(archive).size < 50 * 1024 * 1024, 'archive must be < 50 MB')
  for (const exe of ['rg.exe', 'fd.exe', 'jq.exe']) {
    const p = join(binDir, exe)
    assert.equal(existsSync(p), true, `missing ${p}`)
    assert.ok(statSync(p).size > 100 * 1024, `${exe} looks unexpectedly small`)
  }
})
