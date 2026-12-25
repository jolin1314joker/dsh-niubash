/**
 * dsh-niubash/auto-bootstrap — stateful interactive dependency installer.
 *
 * Startup never runs `winget` silently. Instead, the browser modal queries
 * `getStatus()` and only invokes `startInstall()` after the user clicks
 * 「一键安装」. Progress is polled via `GET /dsh-niubash/api/deps/status`.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

import { debugLog, warnLog } from './log.js'
import { resolveNiubash } from './shell-resolver.js'
import { detectFastCli } from './fast-cli.js'

export const BOOTSTRAP_PACKAGES = Object.freeze([
  {
    key: 'niubash',
    wingetId: 'Unixwin.Niubash',
    label: 'Niubash',
    description: '原生高速 Windows Bash',
    command: 'winget install -e Unixwin.Niubash',
  },
  {
    key: 'rg',
    wingetId: 'BurntSushi.ripgrep.MSVC',
    label: 'ripgrep (rg)',
    description: '极速代码全文搜索',
    command: 'winget install BurntSushi.ripgrep.MSVC',
  },
  {
    key: 'fd',
    wingetId: 'sharkdp.fd',
    label: 'fd',
    description: '极速文件查找',
    command: 'winget install sharkdp.fd',
  },
  {
    key: 'jq',
    wingetId: 'jqlang.jq',
    label: 'jq',
    description: 'JSON 命令行处理',
    command: 'winget install jqlang.jq',
  },
])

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
    spawnAsync,
    readRegistryPath: async (hive) => {
      const res = await spawnAsync('reg', ['query', hive, '/v', 'Path'], { timeoutMs: 5000 })
      if (res.status !== 0 || !res.stdout) return ''
      const match = res.stdout.match(/^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im)
      return match ? match[1].trim() : ''
    },
  }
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

const WINGET_ALREADY_INSTALLED_CODES = new Set([
  2316632107, // 0x8A15002B unsigned (UPDATE_NOT_APPLICABLE / no newer version)
  -1978335189, // 0x8A15002B signed
])

function lastUsefulLine(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[\b\r]+/g, '').trim())
    .filter((l) => l && !/^[-\\|/ ]+$/.test(l))
  return lines.length > 0 ? lines[lines.length - 1] : ''
}

function formatWingetFailure(res) {
  if (res.error) return res.error.message ?? String(res.error)
  const detail = lastUsefulLine(res.stderr) || lastUsefulLine(res.stdout)
  return detail ? `exit ${res.status}: ${detail}` : `exit ${res.status}`
}

/**
 * Create a stateful interactive installer controller for HTTP routes & UI polling.
 */
export function createDepsInstaller({
  isPromptEnabled = () => true,
  extraDirs = [],
  onInstalled = undefined,
  resolveNiubashFn = resolveNiubash,
  detectFastCliFn = detectFastCli,
  io = defaultIo(),
} = {}) {
  let state = 'idle' // 'idle' | 'installing' | 'completed' | 'partial' | 'failed'
  let wingetAvailable = null
  let needsRestart = false
  let progress = { done: 0, total: 0, percent: 0, currentKey: '', currentLabel: '' }
  let activeRun = null

  const items = BOOTSTRAP_PACKAGES.map((pkg) => ({
    key: pkg.key,
    wingetId: pkg.wingetId,
    label: pkg.label,
    description: pkg.description,
    command: pkg.command,
    status: 'missing', // 'installed' | 'missing' | 'queued' | 'installing' | 'done' | 'failed'
    error: '',
  }))

  const snapshot = () => {
    const platform = io.platform ?? process.platform
    const missingCount = items.filter((it) => it.status === 'missing' || it.status === 'failed').length
    const allInstalled = items.every((it) => it.status === 'installed' || it.status === 'done')
    return {
      platform,
      promptEnabled: Boolean(isPromptEnabled()),
      wingetAvailable,
      state,
      allInstalled,
      missingCount,
      needsRestart,
      progress: { ...progress },
      items: items.map((it) => ({ ...it })),
    }
  }

  const probeWinget = async () => {
    const res = await io.spawnAsync('winget', ['--version'], { timeoutMs: 8000 })
    wingetAvailable = !res.error && res.status === 0
    return wingetAvailable
  }

  const refreshProbe = async ({ forcePreserveDone = false } = {}) => {
    const shellCheck = resolveNiubashFn({ io })
    const fastCliCheck = detectFastCliFn({ extraDirs, io })
    for (const it of items) {
      const present = it.key === 'niubash' ? Boolean(shellCheck?.ok) : Boolean(fastCliCheck?.[it.key])
      if (present) {
        it.status = 'installed'
        it.error = ''
      } else if (forcePreserveDone && (it.status === 'done' || it.status === 'failed')) {
        // Keep post-install status visible (newly installed tools may need DSH restart to show in PATH)
      } else {
        it.status = 'missing'
        it.error = ''
      }
    }
    if (wingetAvailable === null) {
      await probeWinget()
    }
  }

  const getStatus = async ({ fresh = false } = {}) => {
    if (state !== 'installing') {
      const preserve = !fresh && (state === 'completed' || state === 'partial' || state === 'failed')
      await refreshProbe({ forcePreserveDone: preserve })
      if (fresh && state !== 'completed') {
        await probeWinget()
      }
    }
    return snapshot()
  }

  const startInstall = async ({ retryFailedOnly = false } = {}) => {
    if (state === 'installing') {
      return snapshot()
    }

    await refreshProbe({ forcePreserveDone: retryFailedOnly })

    const targets = items.filter((it) =>
      retryFailedOnly ? it.status === 'failed' : (it.status === 'missing' || it.status === 'failed'),
    )
    if (targets.length === 0) {
      state = 'completed'
      progress = { done: 0, total: 0, percent: 100, currentKey: '', currentLabel: '' }
      return snapshot()
    }

    const hasWinget = await probeWinget()
    if (!hasWinget) {
      state = 'failed'
      for (const t of targets) {
        t.status = 'failed'
        t.error = '未检测到 winget，请先确认系统已启用应用安装程序或手动运行命令安装。'
      }
      warnLog('winget unavailable; interactive install cannot proceed.')
      return snapshot()
    }

    for (const t of targets) {
      t.status = 'queued'
      t.error = ''
    }
    state = 'installing'
    progress = { done: 0, total: targets.length, percent: 0, currentKey: '', currentLabel: '' }

    // Run asynchronously so POST /api/deps/install returns HTTP 202 immediately
    activeRun = (async () => {
      const installed = []
      const failed = []

      for (let i = 0; i < targets.length; i++) {
        const t = targets[i]
        t.status = 'installing'
        t.error = ''
        progress.currentKey = t.key
        progress.currentLabel = t.label
        debugLog(`interactive install (${i + 1}/${targets.length}): ${t.label} (${t.wingetId})`)

        const args = [
          'install',
          '--exact',
          '--id',
          t.wingetId,
          '--accept-package-agreements',
          '--accept-source-agreements',
          '--silent',
        ]
        const res = await io.spawnAsync('winget', args, { timeoutMs: 180000 })
        const isAlreadyInstalled = !res.error && WINGET_ALREADY_INSTALLED_CODES.has(res.status)
        if (!res.error && (res.status === 0 || isAlreadyInstalled)) {
          t.status = 'done'
          t.error = ''
          installed.push(t.key)
        } else {
          const reason = formatWingetFailure(res)
          t.status = 'failed'
          t.error = reason
          failed.push({ key: t.key, wingetId: t.wingetId, reason })
          warnLog(`failed to install ${t.label} (${t.wingetId}): ${reason}`)
        }

        progress.done = i + 1
        progress.percent = Math.round(((i + 1) / targets.length) * 100)
      }

      progress.currentKey = ''
      progress.currentLabel = ''

      if (installed.length > 0) {
        await refreshProcessPathFromRegistry(io)
        needsRestart = true
        onInstalled?.({ installed, failed })
      }

      const anyFailed = items.some((it) => it.status === 'failed')
      const anyDoneOrInstalled = items.some((it) => it.status === 'done' || it.status === 'installed')
      if (!anyFailed) {
        state = 'completed'
      } else if (installed.length > 0 || anyDoneOrInstalled) {
        state = 'partial'
      } else {
        state = 'failed'
      }
      activeRun = null
    })()

    return snapshot()
  }

  const waitForIdle = async () => {
    if (activeRun) await activeRun
  }

  return {
    getStatus,
    startInstall,
    waitForIdle,
  }
}
