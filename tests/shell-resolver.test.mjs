import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isRejectedGitBashPath,
  resolveGitBash,
  resolveNiubash,
  resolveShell,
} from '../src/shell-resolver.js'

function createMockIo({ env = {}, files = [], spawnMap = {} } = {}) {
  const fileSet = new Set(files.map((f) => f.replace(/\\/g, '/').toLowerCase()))
  return {
    env,
    exists: (p) => fileSet.has(String(p).replace(/\\/g, '/').toLowerCase()),
    spawn: (file, args) => {
      const key = `${String(file).replace(/\\/g, '/').toLowerCase()} ${args.join(' ')}`
      if (key in spawnMap) return spawnMap[key]
      const fileOnly = String(file).replace(/\\/g, '/').toLowerCase()
      if (fileOnly in spawnMap) return spawnMap[fileOnly]
      return { status: 1, stdout: '', stderr: 'not mocked' }
    },
  }
}

test('rejects WSL, System32, WindowsApps, MSYS2, and Cygwin paths for Git Bash', () => {
  assert.equal(isRejectedGitBashPath('C:\\Windows\\System32\\bash.exe'), true)
  assert.equal(isRejectedGitBashPath('C:/Users/me/AppData/Local/Microsoft/WindowsApps/bash.exe'), true)
  assert.equal(isRejectedGitBashPath('C:/msys64/usr/bin/bash.exe'), true)
  assert.equal(isRejectedGitBashPath('C:/cygwin64/bin/bash.exe'), true)
  assert.equal(isRejectedGitBashPath('C:/wsl/bash.exe'), true)
  assert.equal(isRejectedGitBashPath('C:/Program Files/Git/bin/bash.exe'), false)
})

test('resolveNiubash finds default install and derives NIU_ROOT from winuxcmd', () => {
  const niu = 'C:/Users/Dev/AppData/Local/Programs/Niubash/niu.exe'
  const winuxcmd = 'C:/Users/Dev/AppData/Local/Programs/Niubash/winuxcmd/usr/bin/winuxcmd.exe'
  const io = createMockIo({
    env: { LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local' },
    files: [niu, winuxcmd],
    spawnMap: {
      [`${niu.toLowerCase()} -c echo niubash-ok`]: { status: 0, stdout: 'niubash-ok\n', stderr: '' },
    },
  })

  const res = resolveNiubash({ io })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'niubash')
  assert.equal(res.path, niu)
  assert.equal(res.root, 'C:/Users/Dev/AppData/Local/Programs/Niubash/winuxcmd')
})

test('resolveGitBash verifies MINGW uname and rejects System32 even on PATH', () => {
  const gitBash = 'C:/Program Files/Git/bin/bash.exe'
  const wslBash = 'C:/Windows/System32/bash.exe'
  const io = createMockIo({
    env: {
      ProgramFiles: 'C:\\Program Files',
      PATH: 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd',
    },
    files: [wslBash, gitBash],
    spawnMap: {
      [`${gitBash.toLowerCase()} -c uname -s`]: { status: 0, stdout: 'MINGW64_NT-10.0-26100\n', stderr: '' },
    },
  })

  const res = resolveGitBash({ io })
  assert.equal(res.ok, true)
  assert.equal(res.backend, 'gitbash')
  assert.equal(res.path, gitBash)
  assert.equal(res.root, 'C:/Program Files/Git')
})

test('resolveShell auto-falls back from missing Niubash to Git Bash when enabled', () => {
  const gitBash = 'C:/Program Files/Git/bin/bash.exe'
  const io = createMockIo({
    env: { LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local', ProgramFiles: 'C:\\Program Files' },
    files: [gitBash],
    spawnMap: {
      [`${gitBash.toLowerCase()} -c uname -s`]: { status: 0, stdout: 'MINGW64_NT-10.0-26100\n', stderr: '' },
    },
  })

  const withFallback = resolveShell({ backend: 'niubash', autoFallbackToGitBash: true, io })
  assert.equal(withFallback.ok, true)
  assert.equal(withFallback.backend, 'gitbash')
  assert.equal(withFallback.fallbackFrom, 'niubash')

  const withoutFallback = resolveShell({ backend: 'niubash', autoFallbackToGitBash: false, io })
  assert.equal(withoutFallback.ok, false)
  assert.equal(withoutFallback.backend, 'niubash')
  assert.match(withoutFallback.reason, /winget install -e Unixwin\.Niubash/)
})

test('explicit configured shellPath is never overridden by auto-fallback', () => {
  const gitBash = 'C:/Program Files/Git/bin/bash.exe'
  const io = createMockIo({
    env: { ProgramFiles: 'C:\\Program Files' },
    files: [gitBash],
    spawnMap: {
      [`${gitBash.toLowerCase()} -c uname -s`]: { status: 0, stdout: 'MINGW64_NT-10.0-26100\n', stderr: '' },
    },
  })

  const res = resolveShell({
    backend: 'niubash',
    configured: 'D:/missing/niu.exe',
    autoFallbackToGitBash: true,
    io,
  })
  assert.equal(res.ok, false)
  assert.equal(res.source, 'configured')
  assert.equal(res.fallbackFrom, undefined)
})
