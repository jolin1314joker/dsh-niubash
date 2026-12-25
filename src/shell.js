/**
 * dsh-niubash/shell — Route B private isolated Bash executor.
 *
 * Extends `@deepseek-ai/dsh-bash-sandbox` inside an isolated `ctx.isolate('shell')`
 * scope so the host's root `ctx.shell` (official PowerShell executor) is untouched.
 *
 * Exports `createExecutorClass(BaseClass, z)` so unit tests can run cleanly
 * without `@deepseek-ai/dsh-bash-sandbox` installed in node_modules.
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { warnLog } from './log.js'
import { resolveShellCached } from './shell-resolver.js'
import { bundledBinDir, prependBinDirToPath } from './bundled-runtime.js'

export function expandHomePath(value) {
  const raw = typeof value === 'string' ? value.trim().replace(/^["']|["']$/g, '') : ''
  if (!raw) return ''
  if (raw === '~') return homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return join(homedir(), raw.slice(2))
  return raw
}

function live(schema) {
  return typeof schema?.volatile === 'function' ? schema.volatile() : schema
}

/**
 * Build executor Config schema compatible with `@deepseek-ai/dsh-bash-sandbox`.
 */
export function createShellConfig(z) {
  return z.object({
    cwd: live(z.string()),
    timeoutMs: live(z.number().default(120000)),
    maxTimeoutMs: live(z.number().default(600000)),
    maxOutputBytes: live(z.number().default(64000)),
    maxSpillBytes: live(z.number().default(64 * 1024 * 1024)),
    graceMs: live(z.number().default(3000)),
    shellBackend: z.string().default('niubash'),
    shellPath: z.string().default(''),
    autoFallbackToGitBash: z.boolean().default(true),
    allowUnconfined: z.boolean().default(false),
    initScript: z.string().default(''),
  })
}

function readKnob(value, fallback) {
  if (value && typeof value.get === 'function') return value.get()
  return value === undefined ? fallback : value
}

/**
 * Stamp sandbox metadata onto an execution handle without losing identity.
 */
export function decorateExecution(ex, sandbox) {
  if (!ex || typeof ex !== 'object') return ex
  ex.sandbox = sandbox
  if (typeof ex.result === 'function') {
    const base = ex.result.bind(ex)
    let memo
    ex.result = () => {
      memo ??= Promise.resolve(base()).then((res) =>
        res && typeof res === 'object' ? { ...res, sandbox } : res,
      )
      return memo
    }
  }
  return ex
}

/**
 * Build the private executor class over a given `SandboxBashExecutor` base class.
 */
export function createExecutorClass(BaseClass, schemaZ, {
  readSettings = () => ({}),
  platform = process.platform,
  resolveFn = resolveShellCached,
  unavailableErrorType = undefined,
} = {}) {
  const Config = schemaZ ? createShellConfig(schemaZ) : undefined

  class NiubashSandboxExecutor extends BaseClass {
    static inject = ['subprocess', 'sandbox', 'sandboxPolicy']
    static Config = Config

    _warnedFallback = false
    _warnedUnconfined = false

    shellResolution() {
      const cfg = this.config ?? {}
      const liveSettings = readSettings() ?? {}
      const backend = liveSettings.shellBackend ?? readKnob(cfg.shellBackend, 'niubash')
      const configured = liveSettings.shellPath ?? readKnob(cfg.shellPath, '')
      const autoFallbackToGitBash = liveSettings.autoFallbackToGitBash ?? readKnob(cfg.autoFallbackToGitBash, true)
      return resolveFn({ backend, configured, autoFallbackToGitBash })
    }

    requireShell() {
      const res = this.shellResolution()
      if (!res.ok) {
        const err = new Error(`[dsh-niubash] ${res.reason}`)
        err.code = 'SHELL_UNAVAILABLE'
        throw err
      }
      if (res.fallbackFrom && !this._warnedFallback) {
        this._warnedFallback = true
        warnLog(`Niubash unavailable (${res.primaryReason}); falling back to Git Bash at ${res.path}`)
      }
      return res
    }

    policyUnavailableError(mode) {
      const knownMode = mode === 'read-only' || mode === 'workspace-write' ? mode : 'unresolved'
      const detail = 'dsh-niubash does not provide verified Windows OS confinement for Niubash/Git Bash. '
        + 'Command was not started (fail-closed). Select danger-full-access for this session, or explicitly '
        + 'enable allowUnconfined in dsh-niubash settings if you accept unconfined shell execution.'
      if (typeof unavailableErrorType === 'function') {
        return new unavailableErrorType(knownMode, detail)
      }
      const err = new Error(`sandbox mode "${knownMode}" cannot execute Bash on this Windows host. ${detail}`)
      err.name = 'SandboxUnavailableError'
      err.code = 'SANDBOX_UNAVAILABLE'
      return err
    }

    resolveRoute(spec) {
      const mode = spec?.sandboxPolicy?.mode
      if (mode === 'danger-full-access') return { mode, unconfined: false }
      if (platform === 'win32') {
        const liveSettings = readSettings() ?? {}
        const allowUnconfined = liveSettings.allowUnconfined ?? readKnob(this.config?.allowUnconfined, false)
        if (allowUnconfined !== true) {
          throw this.policyUnavailableError(mode)
        }
        if (mode !== undefined) return { mode, unconfined: true }
      }
      return undefined
    }

    withParityEnv(spec, resolved) {
      const baseEnv = spec?.dshEnv && typeof spec.dshEnv === 'object' ? { ...spec.dshEnv } : {}
      const extraEnv = { ...baseEnv }

      // Keep line endings consistent with Linux expectations for Git commands
      if (extraEnv.GIT_CONFIG_COUNT === undefined) {
        extraEnv.GIT_CONFIG_COUNT = '1'
        extraEnv.GIT_CONFIG_KEY_0 = 'core.autocrlf'
        extraEnv.GIT_CONFIG_VALUE_0 = 'input'
      }

      if (resolved.backend === 'niubash' && resolved.root) {
        extraEnv.NIU_ROOT = resolved.root
      }

      const binDir = bundledBinDir()
      if (existsSync(binDir)) {
        if (!extraEnv.PATH && !extraEnv.Path && process.env.PATH) {
          extraEnv.PATH = process.env.PATH
        }
        prependBinDirToPath(binDir, extraEnv)
      }

      const liveSettings = readSettings() ?? {}
      const initScriptRaw = liveSettings.initScript ?? readKnob(this.config?.initScript, '')
      const initScript = expandHomePath(initScriptRaw)
      if (initScript) {
        extraEnv.BASH_ENV = initScript
      }

      return { ...spec, dshEnv: extraEnv }
    }

    confine(command, policy, signal) {
      const resolved = this.requireShell()
      if (typeof super.confine === 'function') {
        return super.confine([resolved.path, '-c', command], policy, signal)
      }
      return { argv: [resolved.path, '-c', command], policy, signal }
    }

    async execute(spec) {
      const route = this.resolveRoute(spec)
      if (route === undefined) {
        const resolved = this.requireShell()
        const routed = this.withParityEnv(spec, resolved)
        return super.execute(routed)
      }

      const resolved = this.requireShell()
      const routed = this.withParityEnv(spec, resolved)
      const argv = [resolved.path, '-c', routed.command]

      if (route.unconfined && !this._warnedUnconfined) {
        this._warnedUnconfined = true
        warnLog(`allowUnconfined is ON: mode "${route.mode}" runs without shell-level file write confinement.`)
      }

      const sandbox = {
        mode: route.mode,
        denied: false,
        backend: resolved.backend,
        ...(route.unconfined ? { enforcement: 'unconfined' } : {}),
      }

      return Promise.resolve(this.executeArgv(routed, argv)).then((ex) => decorateExecution(ex, sandbox))
    }
  }

  return NiubashSandboxExecutor
}

/**
 * Dynamically load `@deepseek-ai/dsh-bash-sandbox` at runtime on a real DSH host.
 */
export async function loadHostSandboxModule(ctx) {
  if (ctx?.baseUrl) {
    try {
      const { createRequire } = await import('node:module')
      const { pathToFileURL } = await import('node:url')
      const resolved = createRequire(ctx.baseUrl).resolve('@deepseek-ai/dsh-bash-sandbox')
      return await import(pathToFileURL(resolved).href)
    } catch {
      // fall through
    }
  }
  return import('@deepseek-ai/dsh-bash-sandbox')
}
