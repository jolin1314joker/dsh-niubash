/**
 * dsh-niubash/auto-bootstrap — non-blocking background installer for Windows.
 *
 * On startup, checks whether Niubash and fast CLIs (rg, fd, jq) are present.
 * Missing tools are installed silently via `winget` in the background while
 * Git Bash seamlessly handles commands in the meantime.
 *
 * Failures are recorded with a 24-hour cooldown in
 * `~/.dsh/dsh-niubash/bootstrap-state.json` so startup never loops or nags.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { debugLog, warnLog } from './log.js'
import { resolveNiubash } from './shell-resolver.js'
import { detectFastCli } from './fast-cli.js'

export const DEFAULT_COOLDOWN_MS = 24 * 60 * 60 * 1000

export const BOOTSTRAP_PACKAGES = Object.freeze([
  { key: 'niubash', wingetId: 'Unixwin.Niubash', label: 'Niubash' },
  { key: 'rg', wingetId: 'BurntSushi.ripgrep.MSVC', label: 'ripgrep (rg)' },
  { key: 'fd', wingetId: 'sharkdp.fd', label: 'fd' },
  { key: 'jq', wingetId: 'jqlang.jq', label: 'jq' },
])

export function defaultStatePath() {
  return join(homedir(), '.dsh', 'dsh-niubash', 'bootstrap-state.json')
}

function readJsonState(statePath, io) {
  try {
    if (!io.exists(statePath)) return { failures: {}, installed: {} }
    const raw = io.readFile(statePath)
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { failures: {}, installed: {} }
    return {
      failures: parsed.failures && typeof parsed.failures === 'object' ? parsed.failures : {},
      installed: parsed.installed && typeof parsed.installed === 'object' ? parsed.installed : {},
    }
  } catch {
    return { failures: {}, installed: {} }
  }
}

function writeJsonState(statePath, state, io) {
  try {
    io.writeFile(statePath, JSON.stringify(state, null, 2) + '\n')
  } catch (err) {
    warnLog(`failed to persist bootstrap state: ${err?.message ?? err}`)
  }
}

function spawnAsync(command, args, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    let child
    try {
      child = spawn(command, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      finish({ status: null, stdout: '', stderr: '', error })
      return
    }

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish({ status: null, stdout, stderr, error: new Error(`timeout after ${timeoutMs}ms`) })
    }, timeoutMs)

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 16000) stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 16000) stderr += String(chunk)
    })
    child.on('error', (error) => finish({ status: null, stdout, stderr, error }))
    child.on('close', (status) => finish({ status, stdout, stderr, error: undefined }))
  })
}

function defaultIo() {
  return {
    platform: process.platform,
    env: process.env,
    exists: (p) => {
      try {
        return Boolean(p) && existsSync(p)
      } catch {
        return false
      }
    },
    readFile: (p) => readFileSync(p, 'utf8'),
    writeFile: (p, content) => {
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, content, 'utf8')
    },
    spawnAsync,
    readRegistryPath: async (hive) => {
      const res = await spawnAsync('reg', ['query', hive, '/v', 'Path'], { timeoutMs: 5000 })
      if (res.status !== 0 || !res.stdout) return ''
      const match = res.stdout.match(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im)
      return match ? match[1].trim() : ''
    },
    now: () => Date.now(),
  }
}

/**
 * Determine which bootstrap packages are missing and outside failure cooldown.
 */
export function planMissingPackages({
  shellCheck,
  fastCliCheck,
  state = { failures: {} },
  now = Date.now(),
  cooldownMs = DEFAULT_COOLDOWN_MS,
} = {}) {
  const missing = []
  const failures = state?.failures ?? {}

  for (const pkg of BOOTSTRAP_PACKAGES) {
    const isPresent = pkg.key === 'niubash'
      ? Boolean(shellCheck?.ok)
      : Boolean(fastCliCheck?.[pkg.key])
    if (isPresent) continue

    const lastFail = failures[pkg.key]
    const lastTs = typeof lastFail === 'number' ? lastFail : lastFail?.at
    if (typeof lastTs === 'number' && now - lastTs < cooldownMs) {
      debugLog(`skipping ${pkg.label} (failure cooldown active)`)
      continue
    }
    missing.push(pkg)
  }

  return missing
}

/**
 * Merge newly installed directories from HKCU/HKLM Path into process.env.PATH.
 */
export async function refreshProcessPathFromRegistry(io = defaultIo()) {
  if (typeof io.readRegistryPath !== 'function') return []
  const env = io.env ?? process.env
  const currentRaw = env.PATH ?? env.Path ?? ''
  const existing = currentRaw.split(';').map((s) => s.trim()).filter(Boolean)
  const seen = new Set(existing.map((s) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()))
  const added = []

  for (const hive of [
    'HKCU\\Environment',
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
  ]) {
    let raw = ''
    try {
      raw = await io.readRegistryPath(hive)
    } catch {
      continue
    }
    if (!raw) continue
    for (const part of raw.split(';')) {
      const cleaned = part.trim()
      if (!cleaned) continue
      const key = cleaned.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      existing.push(cleaned)
      added.push(cleaned)
    }
  }

  if (added.length > 0) {
    env.PATH = existing.join(';')
    if ('Path' in env && env.Path !== env.PATH) {
      env.Path = env.PATH
    }
  }
  return added
}

let inFlight = false
let warnedNoWinget = false

export async function runAutoBootstrap({
  enabled = true,
  statePath = defaultStatePath(),
  extraDirs = [],
  cooldownMs = DEFAULT_COOLDOWN_MS,
  onInstalled = undefined,
  resolveNiubashFn = resolveNiubash,
  detectFastCliFn = detectFastCli,
  io = defaultIo(),
} = {}) {
  const platform = io.platform ?? process.platform
  if (!enabled || platform !== 'win32') {
    return { status: 'skipped', installed: [], failed: [] }
  }
  if (inFlight) {
    return { status: 'busy', installed: [], failed: [] }
  }

  inFlight = true
  try {
    const shellCheck = resolveNiubashFn({ io })
    const fastCliCheck = detectFastCliFn({ extraDirs, io })
    const state = readJsonState(statePath, io)
    const now = typeof io.now === 'function' ? io.now() : Date.now()
    const missing = planMissingPackages({ shellCheck, fastCliCheck, state, now, cooldownMs })

    if (missing.length === 0) {
      return { status: 'up-to-date', installed: [], failed: [] }
    }

    const wingetCheck = await io.spawnAsync('winget', ['--version'], { timeoutMs: 8000 })
    if (wingetCheck.error || wingetCheck.status !== 0) {
      if (!warnedNoWinget) {
        warnedNoWinget = true
        warnLog('winget is unavailable; skipping automatic install of Niubash and fast CLIs.')
      }
      return { status: 'no-winget', installed: [], failed: [], missing: missing.map((m) => m.key) }
    }

    const installed = []
    const failed = []

    for (const pkg of missing) {
      debugLog(`installing ${pkg.label} (${pkg.wingetId}) via winget...`)
      const args = [
        'install',
        '--exact',
        '--id',
        pkg.wingetId,
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--silent',
        '--disable-interactivity',
      ]
      const res = await io.spawnAsync('winget', args, { timeoutMs: 180000 })
      if (!res.error && res.status === 0) {
        installed.push(pkg.key)
        state.installed[pkg.key] = now
        delete state.failures[pkg.key]
        debugLog(`installed ${pkg.label} successfully`)
      } else {
        const reason = res.error?.message ?? `exit ${res.status}`
        failed.push({ key: pkg.key, wingetId: pkg.wingetId, reason })
        state.failures[pkg.key] = { at: now, reason }
        warnLog(`failed to auto-install ${pkg.label} (${pkg.wingetId}): ${reason}`)
      }
    }

    writeJsonState(statePath, state, io)

    let addedPaths = []
    if (installed.length > 0) {
      addedPaths = await refreshProcessPathFromRegistry(io)
      onInstalled?.({ installed, failed, addedPaths })
    }

    return {
      status: failed.length === 0 ? 'installed' : installed.length > 0 ? 'partial' : 'failed',
      installed,
      failed,
      addedPaths,
    }
  } finally {
    inFlight = false
  }
}

export function __resetBootstrapGuardsForTest() {
  inFlight = false
  warnedNoWinget = false
}
