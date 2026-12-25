/**
 * dsh-niubash — minimal pure-JS Windows Bash plugin for DeepSeek Harness.
 *
 * Primary shell: Niubash (native Windows Bash via Rubash + WinuxCmd).
 * Fallback shell: Git for Windows (Git Bash / MSYS2).
 * Interactive setup: pops up a dependency wizard when Niubash or rg/fd/jq are missing.
 * Clean tool surface: single `bash` tool, hides `pwsh`, zero extra tools.
 * Unified POSIX path dialect (`/c/...`, `/tmp`, `~`) + fast CLI (`rg`/`fd`/`jq`/`sg`) hint.
 */

import { join } from 'node:path'

import { debugLog, warnLog } from './log.js'
import { loadSchemastery } from './schemastery.js'
import { clearShellCache, resolveShellCached } from './shell-resolver.js'
import { detectFastCli, formatFastCliHint } from './fast-cli.js'
import { buildTranslateEnv } from './path-dialect.js'
import { createExecutorClass, loadHostSandboxModule } from './shell.js'
import { resolveHostModule } from './bash-tool.js'
import { mountInlineTools, mountPrivateExecutor } from './inline-tools.js'
import { mountDialect } from './dialect-hooks.js'
import { mountTerminalAdopt } from './terminal-adopt.js'
import { createDepsInstaller } from './auto-bootstrap.js'
import { bundledBinDir, ensureBundledNiubash, prependBinDirToPath } from './bundled-runtime.js'

export const name = 'dsh-niubash'

export function createPluginConfig(z) {
  return z.object({
    promptInstallDeps: z.boolean().default(true),
    shellBackend: z.union([z.const('niubash'), z.const('gitbash')]).default('niubash'),
    autoFallbackToGitBash: z.boolean().default(true),
    shellPath: z.string().default(''),
    posixPaths: z.boolean().default(true),
    localTools: z.array(z.string()).default([]),
    detectFastCli: z.boolean().default(true),
    autoTerminalShell: z.boolean().default(true),
    allowUnconfined: z.boolean().default(false),
    initScript: z.string().default(''),
  })
}

const schema = await loadSchemastery()
export const Config = schema.z ? createPluginConfig(schema.z) : undefined

function readField(cfg, key, fallback) {
  const val = cfg?.[key]
  if (val && typeof val.get === 'function') return val.get()
  return val === undefined ? fallback : val
}

export function buildPathMapPayload(resolved, platform = process.platform) {
  return {
    platform,
    backend: resolved?.ok ? resolved.backend : '',
    shellRoot: resolved?.ok ? resolved.root : '',
    home: (process.env.USERPROFILE ?? process.env.HOME ?? '').replace(/\\/g, '/'),
    temp: (process.env.TEMP ?? process.env.TMP ?? '').replace(/\\/g, '/'),
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => {
      if (raw.length < 8192) raw += String(chunk)
    })
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(raw)
        resolve(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', () => resolve({}))
  })
}

export async function apply(ctx, config = {}) {
  if (process.platform !== 'win32') {
    debugLog('non-Windows host detected; plugin mounts inert')
    return
  }

  // Expose bundled rg/fd/jq immediately on PATH and extract bundled Niubash once locally
  const vendorBin = bundledBinDir()
  prependBinDirToPath(vendorBin)
  const bundledNiu = ensureBundledNiubash()
  if (bundledNiu.ok && bundledNiu.extracted) {
    clearShellCache()
  }

  const readSettings = () => ({
    promptInstallDeps: readField(config, 'promptInstallDeps', true),
    shellBackend: readField(config, 'shellBackend', 'niubash'),
    autoFallbackToGitBash: readField(config, 'autoFallbackToGitBash', true),
    shellPath: readField(config, 'shellPath', ''),
    posixPaths: readField(config, 'posixPaths', true),
    localTools: readField(config, 'localTools', []),
    detectFastCli: readField(config, 'detectFastCli', true),
    autoTerminalShell: readField(config, 'autoTerminalShell', true),
    allowUnconfined: readField(config, 'allowUnconfined', false),
    initScript: readField(config, 'initScript', ''),
  })

  const readResolved = () => {
    const s = readSettings()
    return resolveShellCached({
      backend: s.shellBackend,
      configured: s.shellPath,
      autoFallbackToGitBash: s.autoFallbackToGitBash,
    })
  }

  const readBackendLabel = () => {
    const r = readResolved()
    return r.backend === 'gitbash' ? 'Git Bash' : 'Niubash'
  }

  const readFastCliHint = () => {
    if (!readSettings().detectFastCli) return ''
    const r = readResolved()
    const extraDirs = [vendorBin, ...(r.ok && r.root ? [join(r.root, 'usr', 'bin')] : [])]
    return formatFastCliHint(detectFastCli({ extraDirs }))
  }

  const readTranslateEnv = () => {
    const r = readResolved()
    return buildTranslateEnv({ shellRoot: r.ok ? r.root : '' })
  }

  const initial = readResolved()
  if (!initial.ok) {
    warnLog(initial.reason)
  } else if (initial.fallbackFrom) {
    warnLog(`Niubash not found; using Git Bash fallback at ${initial.path}`)
  } else {
    debugLog(`resolved ${initial.backend} at ${initial.path} (root: ${initial.root})`)
  }

  // Invalidate resolution cache on live config edits
  ctx.on?.('loader/volatile-update', () => {
    clearShellCache()
  })

  // Stateful interactive dependency installer (only triggers if user clicks when bundled binaries are absent)
  const depsInstaller = createDepsInstaller({
    isPromptEnabled: () => readSettings().promptInstallDeps === true,
    extraDirs: [vendorBin],
    onInstalled: (summary) => {
      clearShellCache()
      debugLog(`deps installed via wizard: ${summary.installed.join(', ')}`)
    },
  })

  // Register HTTP endpoints: pathmap (sidebar rescue) & deps (interactive setup modal)
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (wctx) => {
      if (typeof wctx.webServer?.register !== 'function') return

      const disposePathMap = wctx.webServer.register({
        kind: 'prefix',
        path: '/dsh-niubash/api/pathmap',
        handler: (_req, res) => {
          sendJson(res, 200, buildPathMapPayload(readResolved()))
        },
      })

      const disposeDeps = wctx.webServer.register({
        kind: 'prefix',
        path: '/dsh-niubash/api/deps',
        handler: async (req, res) => {
          try {
            const url = new URL(req.url ?? '/', 'http://localhost')
            const pathname = url.pathname.replace(/\/+$/, '')
            const method = String(req.method ?? 'GET').toUpperCase()

            if (method === 'GET' && pathname.endsWith('/status')) {
              const fresh = url.searchParams.get('fresh') === '1'
              sendJson(res, 200, await depsInstaller.getStatus({ fresh }))
              return
            }
            if (method === 'POST' && pathname.endsWith('/install')) {
              const body = await readJsonBody(req)
              const snap = await depsInstaller.startInstall({
                retryFailedOnly: Boolean(body.retryFailedOnly),
              })
              sendJson(res, 202, snap)
              return
            }
            sendJson(res, 404, { error: 'Not found' })
          } catch (err) {
            sendJson(res, 500, { error: err?.message ?? String(err) })
          }
        },
      })

      if (typeof wctx.effect === 'function') {
        if (typeof disposePathMap === 'function') wctx.effect(() => disposePathMap)
        if (typeof disposeDeps === 'function') wctx.effect(() => disposeDeps)
      }
    })
  }

  // Mount POSIX path dialect hooks
  mountDialect(ctx, {
    isEnabled: () => readSettings().posixPaths === true,
    readEnv: readTranslateEnv,
    readExtraLocalTools: () => readSettings().localTools,
    readBackendLabel,
  })

  // Optional sidebar terminal adoption (only when user has not configured a shell)
  mountTerminalAdopt(ctx, {
    isEnabled: () => readSettings().autoTerminalShell === true,
    readResolved,
  })

  // Load host sandbox base class & tools helper and mount Route B private executor
  try {
    const [sandboxMod, toolsMod] = await Promise.all([
      loadHostSandboxModule(ctx),
      resolveHostModule(ctx, '@deepseek-ai/dsh-tools'),
    ])
    const BaseClass = sandboxMod?.SandboxBashExecutor
    if (typeof BaseClass !== 'function') {
      warnLog('@deepseek-ai/dsh-bash-sandbox SandboxBashExecutor unavailable; bash tool disabled')
      return
    }

    const ExecutorClass = createExecutorClass(BaseClass, schema.z, {
      readSettings,
      unavailableErrorType: sandboxMod?.SandboxUnavailableError,
    })

    const executor = mountPrivateExecutor(ctx, ExecutorClass)
    mountInlineTools(ctx, {
      executor,
      toolsModule: toolsMod,
      readBackendLabel,
      readFastCliHint,
    })
  } catch (err) {
    warnLog(`failed to initialize private bash executor: ${err?.message ?? err}`)
  }
}
