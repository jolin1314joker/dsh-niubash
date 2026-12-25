import test from 'node:test'
import assert from 'node:assert/strict'

import { detectFastCli, formatFastCliHint } from '../src/fast-cli.js'

test('detectFastCli probes PATH and extra shell usr/bin dirs', () => {
  const files = new Set([
    'c:/tools/rg.exe',
    'c:/niubash/winuxcmd/usr/bin/jq.exe',
  ])
  const io = {
    env: { PATH: 'C:\\Windows\\System32;C:\\Tools' },
    exists: (p) => files.has(String(p).replace(/\\/g, '/').toLowerCase()),
  }

  const found = detectFastCli({ extraDirs: ['C:/niubash/winuxcmd/usr/bin'], io })
  assert.equal(found.rg, true)
  assert.equal(found.fd, false)
  assert.equal(found.jq, true)
  assert.equal(found.sg, false)
  assert.deepEqual(found.available, ['rg', 'jq'])

  const hint = formatFastCliHint(found)
  assert.equal(hint, 'Fast CLI available: rg (prefer over grep), jq (for JSON).')
})

test('formatFastCliHint returns empty string when no fast CLI is found', () => {
  assert.equal(formatFastCliHint({ rg: false, fd: false, jq: false, sg: false, available: [] }), '')
  assert.equal(formatFastCliHint(null), '')
})
