/**
 * dsh-niubash/shell-resolver — dual-backend Windows Bash resolver.
 *
 * Primary: Niubash (`niu.exe`, native Windows Bash via Rubash + WinuxCmd).
 * Fallback: Git for Windows (`bash.exe`, MSYS2).
 *
 * Hard rules:
 * - Never fall back to PowerShell, cmd.exe, WSL, MSYS2 standalone, or Cygwin.
 * - Explicit `configured` path always wins and is never silently substituted.
 * - Injectable `io` keeps every branch cleanly unit-testable off/on Windows.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { defaultRuntimeDir, findNiuExecutable } from './bundled-runtime.js'

export const NIUBASH_INSTALL_CMD = 'winget install -e Unixwin.Niubash'
export const GIT_BASH_DOWNLOAD_URL = 'https://git-scm.com/download/win'

export const DEFAULT_GIT_BASH = 'C:/Program Files/Git/bin/bash.exe'

/** Path substrings (lowercased, forward-slashed) that disqualify a Git Bash candidate. */
export const REJECTED_GIT_BASH_MARKERS = Object.freeze([
  'system32',
  'windowsapps',
  'msys',
  'cygwin',
  'wsl',
])

export const GIT_BASH_UNAME = /^MINGW(32|64)_NT-/

export function normalizeSlash(p) {
  return String(p ?? '').replace(/\\/g, '/')
}

export function cleanPathInput(p) {
  if (typeof p !== 'string') return ''
  return p.trim().replace(/^["']|["']$/g, '')
}

export function isRejectedGitBashPath(candidate) {
  const norm = normalizeSlash(candidate).toLowerCase()
  return REJECTED_GIT_BASH_MARKERS.some((m) => norm.includes(m))
}

function defaultIo() {
  return {
    env: process.env,
    exists: (p) => {
      try {
        return Boolean(p) && existsSync(p)
      } catch {
        return false
      }
    },
    spawn: (file, args) => {
      try {
        const res = spawnSync(file, args, {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 5000,
        })
        return {
          status: res.status,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
          error: res.error,
        }
      } catch (error) {
        return { status: null, stdout: '', stderr: '', error }
      }
    },
  }
}

function splitPathEnv(env) {
  const raw = env?.PATH ?? env?.Path ?? env?.path ?? ''
  if (!raw) return []
  return raw
    .split(';')
    .map((s) => cleanPathInput(s))
    .filter(Boolean)
}

function dedupePaths(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const cleaned = cleanPathInput(item)
    if (!cleaned) continue
    const key = normalizeSlash(cleaned).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(normalizeSlash(cleaned))
  }
  return out
}

/**
 * Derive NIU_ROOT from a `niu.exe` path by checking standard layouts.
 */
export function deriveNiubashRoot(niuPath, io) {
  const norm = normalizeSlash(niuPath)
  const dir = normalizeSlash(dirname(norm))
  const parent = normalizeSlash(dirname(dir))

  const candidates = [
    join(dir, 'winuxcmd'),
    join(parent, 'winuxcmd'),
    dir,
  ].map(normalizeSlash)

  for (const root of candidates) {
    if (io.exists(normalizeSlash(join(root, 'usr', 'bin', 'winuxcmd.exe')))) {
      return root
    }
  }
  return dir
}

/**
 * Derive Git for Windows install root from `.../Git/bin/bash.exe`.
 */
export function deriveGitBashRoot(bashPath) {
  const norm = normalizeSlash(bashPath)
  const dir = normalizeSlash(dirname(norm))
  if (/\/usr\/bin$/i.test(dir)) {
    return normalizeSlash(resolve(dir, '../..'))
  }
  if (basename(dir).toLowerCase() === 'bin') {
    return normalizeSlash(dirname(dir))
  }
  return dir
}

/**
 * Collect candidate `niu.exe` paths in priority order (bundled runtime first).
 */
export function niubashCandidates(io, extraPaths = []) {
  const env = io.env ?? {}
  const list = [...extraPaths.filter(Boolean)]
  if (io.exists(defaultRuntimeDir())) {
    const bundledNiu = findNiuExecutable(defaultRuntimeDir(), 2, io)
    if (bundledNiu) list.push(bundledNiu)
  }
  if (env.LOCALAPPDATA) {
    list.push(join(env.LOCALAPPDATA, 'Programs', 'Niubash', 'niu.exe'))
    list.push(join(env.LOCALAPPDATA, 'Programs', 'Niubash', 'bin', 'niu.exe'))
  }
  if (env.ProgramFiles) {
    list.push(join(env.ProgramFiles, 'Niubash', 'niu.exe'))
    list.push(join(env.ProgramFiles, 'Niubash', 'bin', 'niu.exe'))
  }
  for (const dir of splitPathEnv(env)) {
    list.push(join(dir, 'niu.exe'))
  }
  const profile = env.USERPROFILE ?? env.HOME
  if (profile) {
    list.push(join(profile, 'scoop', 'apps', 'niubash', 'current', 'niu.exe'))
    list.push(join(profile, 'scoop', 'shims', 'niu.exe'))
  }
  return dedupePaths(list)
}

/**
 * Collect candidate Git for Windows `bash.exe` paths in priority order.
 */
export function gitBashCandidates(io) {
  const env = io.env ?? {}
  const list = [DEFAULT_GIT_BASH]
  const pf = env.ProgramFiles ?? env.PROGRAMFILES
  const pf86 = env['ProgramFiles(x86)']
  const pw64 = env.ProgramW6432
  if (pf) list.push(join(pf, 'Git', 'bin', 'bash.exe'))
  if (pf86) list.push(join(pf86, 'Git', 'bin', 'bash.exe'))
  if (pw64) list.push(join(pw64, 'Git', 'bin', 'bash.exe'))
  if (env.LOCALAPPDATA) {
    list.push(join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'))
  }
  for (const dir of splitPathEnv(env)) {
    const candidate = join(dir, 'bash.exe')
    if (!isRejectedGitBashPath(candidate)) {
      list.push(candidate)
    }
    // Derive from git.exe on PATH
    const gitExe = join(dir, 'git.exe')
    if (io.exists(gitExe)) {
      const parent = dirname(dir)
      list.push(join(parent, 'bin', 'bash.exe'))
    }
  }
  // Probe `git --exec-path` (covers Scoop / Chocolatey shims)
  try {
    const res = io.spawn('git', ['--exec-path'])
    if (res.status === 0 && res.stdout) {
      let cur = normalizeSlash(res.stdout.trim())
      for (let i = 0; i < 4 && cur; i++) {
        list.push(join(cur, 'bin', 'bash.exe'))
        const next = normalizeSlash(dirname(cur))
        if (next === cur) break
        cur = next
      }
    }
  } catch {
    // ignore
  }
  return dedupePaths(list).filter((c) => !isRejectedGitBashPath(c))
}

function verifyNiubash(path, io) {
  if (!io.exists(path)) return { ok: false, reason: `file does not exist: ${path}` }
  const res = io.spawn(path, ['-c', 'echo niubash-ok'])
  if (res.error) return { ok: false, reason: `spawn failed: ${res.error.message ?? res.error}` }
  if (res.status !== 0 || !String(res.stdout).includes('niubash-ok')) {
    return { ok: false, reason: `verification failed (status=${res.status})` }
  }
  return { ok: true, root: deriveNiubashRoot(path, io) }
}

function verifyGitBash(path, io) {
  if (isRejectedGitBashPath(path)) {
    return { ok: false, reason: `rejected non-Git-for-Windows bash path: ${path}` }
  }
  if (!io.exists(path)) return { ok: false, reason: `file does not exist: ${path}` }
  const res = io.spawn(path, ['-c', 'uname -s'])
  if (res.error) return { ok: false, reason: `spawn failed: ${res.error.message ?? res.error}` }
  const uname = String(res.stdout ?? '').trim()
  if (res.status !== 0 || !GIT_BASH_UNAME.test(uname)) {
    return { ok: false, reason: `uname -s returned "${uname}" (expected MINGW*_NT-*)` }
  }
  return { ok: true, root: deriveGitBashRoot(path) }
}

/**
 * Resolve Niubash executable and NIU_ROOT.
 */
export function resolveNiubash({ configured = '', extraPaths = [], io = defaultIo() } = {}) {
  const explicit = cleanPathInput(configured)
  if (explicit) {
    const norm = normalizeSlash(explicit)
    const v = verifyNiubash(norm, io)
    return v.ok
      ? { ok: true, backend: 'niubash', path: norm, root: v.root, reason: '', source: 'configured', candidates: [norm] }
      : { ok: false, backend: 'niubash', path: '', root: '', reason: `Configured Niubash invalid: ${v.reason}`, source: 'configured', candidates: [norm] }
  }

  const candidates = niubashCandidates(io, extraPaths)
  for (const c of candidates) {
    const v = verifyNiubash(c, io)
    if (v.ok) {
      return { ok: true, backend: 'niubash', path: c, root: v.root, reason: '', source: 'auto', candidates }
    }
  }
  return {
    ok: false,
    backend: 'niubash',
    path: '',
    root: '',
    reason: `Niubash (niu.exe) not found. Install via: ${NIUBASH_INSTALL_CMD}`,
    source: 'auto',
    candidates,
  }
}

/**
 * Resolve Git for Windows bash.exe and install root.
 */
export function resolveGitBash({ configured = '', io = defaultIo() } = {}) {
  const explicit = cleanPathInput(configured)
  if (explicit) {
    const norm = normalizeSlash(explicit)
    const v = verifyGitBash(norm, io)
    return v.ok
      ? { ok: true, backend: 'gitbash', path: norm, root: v.root, reason: '', source: 'configured', candidates: [norm] }
      : { ok: false, backend: 'gitbash', path: '', root: '', reason: `Configured Git Bash invalid: ${v.reason}`, source: 'configured', candidates: [norm] }
  }

  const candidates = gitBashCandidates(io)
  for (const c of candidates) {
    const v = verifyGitBash(c, io)
    if (v.ok) {
      return { ok: true, backend: 'gitbash', path: c, root: v.root, reason: '', source: 'auto', candidates }
    }
  }
  return {
    ok: false,
    backend: 'gitbash',
    path: '',
    root: '',
    reason: `Git for Windows (bash.exe) not found. Download: ${GIT_BASH_DOWNLOAD_URL}`,
    source: 'auto',
    candidates,
  }
}

/**
 * Dual-backend resolver: Niubash primary, optional Git Bash auto-fallback.
 * Explicit `configured` path is never overridden by fallback.
 */
export function resolveShell({
  backend = 'niubash',
  configured = '',
  autoFallbackToGitBash = true,
  extraPaths = [],
  io = defaultIo(),
} = {}) {
  const normBackend = backend === 'gitbash' ? 'gitbash' : 'niubash'
  const explicit = cleanPathInput(configured)

  if (normBackend === 'gitbash') {
    return resolveGitBash({ configured: explicit, io })
  }

  const primary = resolveNiubash({ configured: explicit, extraPaths, io })
  if (primary.ok || explicit || !autoFallbackToGitBash) {
    return primary
  }

  const fallback = resolveGitBash({ configured: '', io })
  if (fallback.ok) {
    return {
      ...fallback,
      fallbackFrom: 'niubash',
      primaryReason: primary.reason,
    }
  }

  return {
    ok: false,
    backend: 'niubash',
    path: '',
    root: '',
    reason: `${primary.reason} Fallback Git Bash also unavailable: ${fallback.reason}`,
    source: 'auto',
    candidates: [...primary.candidates, ...fallback.candidates],
  }
}

let cachedKey = ''
let cachedResult = null

export function clearShellCache() {
  cachedKey = ''
  cachedResult = null
}

export function resolveShellCached(options = {}) {
  const key = JSON.stringify({
    backend: options.backend === 'gitbash' ? 'gitbash' : 'niubash',
    configured: cleanPathInput(options.configured),
    autoFallbackToGitBash: options.autoFallbackToGitBash !== false,
  })
  if (options.io) {
    // Non-default injectable io bypasses process cache
    return resolveShell(options)
  }
  if (cachedResult && cachedKey === key) return cachedResult
  const result = resolveShell(options)
  // Cache positive hits cleanly; re-probe on failure after explicit changes or clears
  if (result.ok) {
    cachedKey = key
    cachedResult = result
  }
  return result
}
