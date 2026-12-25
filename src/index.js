/**
 * dsh-niubash — minimal pure-JS Windows Bash plugin for DeepSeek Harness.
 *
 * Primary shell: Niubash (native Windows Bash via Rubash + WinuxCmd).
 * Fallback shell: Git for Windows (Git Bash / MSYS2).
 * Auto-bootstrap: silently installs missing Niubash + rg/fd/jq via winget.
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
import { runAutoBootstrap } from './auto-bootstrap.js'

export const name = 'dsh-niubash'

export function createPluginConfig(z) {
  return z.object({
    autoInstallDeps: z.boolean().default(true),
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

export async function apply(ctx, config = {}) {
  if (process.platform !== 'win32') {
    debugLog('non-Windows host detected; plugin mounts inert')
    return
  }

  const readSettings = () => ({
    autoInstallDeps: readField(config, 'autoInstallDeps', true),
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
    const extraDirs = r.ok && r.root ? [join(r.root, 'usr', 'bin')] : []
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

  // Register read-only pathmap endpoint for right-sidebar link rescue
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (wctx) => {
      if (typeof wctx.webServer?.register === 'function') {
        const dispose = wctx.webServer.register({
          kind: 'prefix',
          path: '/dsh-niubash/api/pathmap',
          handler: (_req, res) => {
            const payload = JSON.stringify(buildPathMapPayload(readResolved()))
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
            res.end(payload)
          },
        })
        if (typeof wctx.effect === 'function' && typeof dispose === 'function') {
          wctx.effect(() => dispose)
        }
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

  // Non-blocking background auto-install of Niubash + rg/fd/jq via winget
  if (readSettings().autoInstallDeps === true) {
    void runAutoBootstrap({
      enabled: true,
      onInstalled: (summary) => {
        clearShellCache()
        debugLog(`auto-bootstrap installed: ${summary.installed.join(', ')}`)
      },
    }).catch((err) => {
      warnLog(`auto-bootstrap failed: ${err?.message ?? err}`)
    })
  }
}
