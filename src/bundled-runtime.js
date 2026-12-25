/**
 * dsh-niubash/bundled-runtime — zero-network local extraction & PATH wiring
 * for pre-packaged Windows x64 binaries (`vendor/win32-x64/`).
 *
 * - `vendor/win32-x64/bin/{rg,fd,jq}.exe` are prepended directly to PATH.
 * - `vendor/win32-x64/niubash-v1.5.8-win-x64.tar.gz` is extracted ONCE into
 *   `~/.dsh/dsh-niubash/runtime/niubash-v1.5.8/` using Windows built-in `tar.exe`.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { debugLog, warnLog } from './log.js'

export const NIUBASH_VERSION = 'v1.5.8'
export const NIUBASH_ARCHIVE_NAME = `niubash-${NIUBASH_VERSION}-win-x64.tar.gz`
export const READY_MARKER = '.ready'

export function pluginRootDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

export function bundledVendorDir(root = pluginRootDir()) {
  return join(root, 'vendor', 'win32-x64')
}

export function bundledBinDir(root = pluginRootDir()) {
  return join(bundledVendorDir(root), 'bin')
}

export function bundledNiubashArchive(root = pluginRootDir()) {
  return join(bundledVendorDir(root), NIUBASH_ARCHIVE_NAME)
}

export function defaultRuntimeDir() {
  return join(homedir(), '.dsh', 'dsh-niubash', 'runtime', `niubash-${NIUBASH_VERSION}`)
}

function normKey(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function normSlash(p) {
  return String(p ?? '').replace(/\\/g, '/')
}

/**
 * Derive NIU_ROOT from a `niu.exe` path (local helper to avoid circular imports).
 */
export function deriveRootFromNiu(niuPath, exists = existsSync) {
  const norm = normSlash(niuPath)
  const dir = normSlash(dirname(norm))
  const parent = normSlash(dirname(dir))
  for (const root of [join(dir, 'winuxcmd'), join(parent, 'winuxcmd'), dir].map(normSlash)) {
    try {
      if (exists(normSlash(join(root, 'usr', 'bin', 'winuxcmd.exe')))) return root
    } catch {
      // ignore
    }
  }
  return dir
}

/**
 * Recursively find `niu.exe` inside `dir` up to `maxDepth`.
 */
export function findNiuExecutable(dir, maxDepth = 2, io = undefined) {
  const exists = io?.exists ?? existsSync
  const readDir = io?.readDir ?? readdirSync
  const isDir = io?.isDir ?? ((p) => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  })

  if (!dir || !exists(dir)) return ''

  const walk = (current, depth) => {
    const direct = join(current, 'niu.exe')
    if (exists(direct)) return normSlash(direct)
    if (depth >= maxDepth) return ''
    let entries = []
    try {
      entries = readDir(current)
    } catch {
      return ''
    }
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry?.name
      if (!name) continue
      const child = join(current, name)
      if (isDir(child)) {
        const hit = walk(child, depth + 1)
        if (hit) return hit
      }
    }
    return ''
  }

  return walk(dir, 0)
}

/**
 * Prepend `binDir` to `env.PATH` (deduped, case-insensitive).
 * Returns true if PATH was modified.
 */
export function prependBinDirToPath(binDir, env = process.env) {
  if (!binDir || !env) return false
  const targetKey = normKey(binDir)
  const currentRaw = env.PATH ?? env.Path ?? ''
  const parts = currentRaw.split(';').map((s) => s.trim()).filter(Boolean)
  const filtered = parts.filter((p) => normKey(p) !== targetKey)
  if (parts.length > 0 && normKey(parts[0]) === targetKey && filtered.length === parts.length - 1) {
    return false
  }
  const next = [binDir, ...filtered].join(';')
  env.PATH = next
  if ('Path' in env && env.Path !== env.PATH) {
    env.Path = next
  }
  return true
}

function defaultTarBinary(exists = existsSync) {
  const winTar = 'C:\\Windows\\System32\\tar.exe'
  try {
    if (exists(winTar)) return winTar
  } catch {
    // ignore
  }
  return 'tar'
}

/**
 * Ensure the bundled Niubash archive is extracted locally into `targetDir`.
 */
export function ensureBundledNiubash({
  archivePath = bundledNiubashArchive(),
  targetDir = defaultRuntimeDir(),
  io = undefined,
} = {}) {
  const exists = io?.exists ?? existsSync
  const mkdir = io?.mkdir ?? ((p) => mkdirSync(p, { recursive: true }))
  const writeFile = io?.writeFile ?? ((p, content) => writeFileSync(p, content, 'utf8'))
  const runTar = io?.runTar ?? ((tarBin, args) => {
    const res = spawnSync(tarBin, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120000,
    })
    return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error }
  })

  const marker = join(targetDir, READY_MARKER)
  if (exists(marker)) {
    const existingNiu = findNiuExecutable(targetDir, 2, io)
    if (existingNiu) {
      return {
        ok: true,
        path: existingNiu,
        root: deriveRootFromNiu(existingNiu, exists),
        extracted: false,
      }
    }
  }

  if (!archivePath || !exists(archivePath)) {
    return { ok: false, path: '', root: '', extracted: false, reason: 'bundled Niubash archive missing' }
  }

  try {
    mkdir(targetDir)
  } catch (err) {
    return { ok: false, path: '', root: '', extracted: false, reason: `mkdir failed: ${err?.message ?? err}` }
  }

  const tarBin = io?.tarBin ?? defaultTarBinary(exists)
  debugLog(`extracting bundled Niubash (${archivePath}) -> ${targetDir}`)
  const res = runTar(tarBin, ['-xzf', archivePath, '-C', targetDir])
  if (res.error || res.status !== 0) {
    const detail = res.error?.message ?? (res.stderr || `exit ${res.status}`).trim()
    warnLog(`failed to extract bundled Niubash: ${detail}`)
    return { ok: false, path: '', root: '', extracted: false, reason: `tar extract failed: ${detail}` }
  }

  const niuPath = findNiuExecutable(targetDir, 2, io)
  if (!niuPath) {
    return { ok: false, path: '', root: '', extracted: false, reason: 'niu.exe not found after extraction' }
  }

  try {
    writeFile(marker, JSON.stringify({ version: NIUBASH_VERSION, niuPath, extractedAt: Date.now() }) + '\n')
  } catch {
    // non-fatal; extraction itself succeeded
  }

  debugLog(`bundled Niubash ready at ${niuPath}`)
  return {
    ok: true,
    path: niuPath,
    root: deriveRootFromNiu(niuPath, exists),
    extracted: true,
  }
}
