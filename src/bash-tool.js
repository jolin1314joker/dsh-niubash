/**
 * dsh-niubash/bash-tool — minimal, Flash-friendly `bash` tool registration.
 *
 * Exposes ONLY the core `bash` tool with a crisp description (~40 tokens +
 * optional ~20-token fast-CLI line when rg/fd/jq/sg are detected).
 * No pathTool, no pwshTool, no native escape-hatch bloat.
 */

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { warnLog } from './log.js'

export function buildBashDescription({ backendLabel = 'Niubash', fastCliHint = '' } = {}) {
  const lines = [
    `Execute a Bash command on Windows via ${backendLabel}. Use POSIX syntax and /c/... paths (e.g. /c/Users/...).`,
    'Commands run in a non-login shell; pass workdir or cd explicitly when needed.',
  ]
  if (fastCliHint) {
    lines.push(fastCliHint)
  }
  return lines.join('\n')
}

export async function resolveHostModule(ctx, specifier) {
  if (ctx?.baseUrl) {
    try {
      const resolved = createRequire(ctx.baseUrl).resolve(specifier)
      return await import(pathToFileURL(resolved).href)
    } catch {
      // fall through
    }
  }
  return import(specifier)
}

function formatExecutionResult(result) {
  if (!result || typeof result !== 'object') return String(result ?? '')
  const parts = []
  if (result.stdout) parts.push(String(result.stdout))
  if (result.stderr) parts.push(String(result.stderr))
  const code = result.exitCode ?? result.code ?? null
  if (code !== null && code !== 0) {
    parts.push(`[exit code: ${code}]`)
  } else if (parts.length === 0) {
    parts.push('[ok]')
  }
  return parts.join('\n')
}

/**
 * Create a Cordis plugin module that registers the clean `bash` tool in an
 * agent's scope.
 */
export function createBashToolModule({
  executor,
  toolsModule,
  readBackendLabel = () => 'Niubash',
  readFastCliHint = () => '',
  readWorkdir = () => undefined,
  mountSignal = undefined,
}) {
  const defineTool = typeof toolsModule?.defineTool === 'function' ? toolsModule.defineTool : undefined

  return {
    name: 'dsh-niubash:bash-tool',
    inject: ['tools'],
    apply(toolCtx) {
      if (typeof defineTool !== 'function') {
        warnLog('@deepseek-ai/dsh-tools defineTool unavailable; skipping bash tool registration')
        return
      }
      if (mountSignal?.aborted) return

      const hasJobs = Boolean(typeof toolCtx.get === 'function' ? toolCtx.get('jobs') : toolCtx.jobs)

      const parameters = {
        command: { type: 'string', description: 'Bash command to execute.' },
        description: { type: 'string', description: 'Short summary of what this command does.' },
        workdir: { type: 'string', description: 'Optional working directory.' },
        timeout_ms: { type: 'number', description: 'Optional timeout in milliseconds.' },
      }
      if (hasJobs) {
        parameters.run_in_background = { type: 'boolean', description: 'Run detached and return a jobId.' }
      }

      const definition = defineTool({
        name: 'bash',
        description: buildBashDescription({
          backendLabel: readBackendLabel(),
          fastCliHint: readFastCliHint(),
        }),
        parameters,
        required: ['command'],
        async execute(args, execCtx = {}) {
          const spec = {
            command: args.command,
            description: args.description,
            workdir: args.workdir ?? readWorkdir(execCtx),
            timeoutMs: args.timeout_ms,
            background: Boolean(args.run_in_background),
            signal: execCtx.signal,
            agent: execCtx.agent,
            sandboxPolicy: execCtx.sandboxPolicy,
          }
          const handle = await executor.execute(spec)
          if (spec.background && handle?.jobId) {
            return { jobId: handle.jobId, status: 'running' }
          }
          const res = typeof handle?.result === 'function' ? await handle.result() : handle
          return {
            output: formatExecutionResult(res),
            exitCode: res?.exitCode ?? res?.code ?? 0,
            sandbox: res?.sandbox,
          }
        },
      })

      let unregister = toolCtx.tools.register(definition)
      const release = () => {
        if (mountSignal) mountSignal.removeEventListener('abort', release)
        const fn = unregister
        unregister = undefined
        try {
          fn?.()
        } catch (err) {
          warnLog(`bash tool withdrawal failed: ${err?.message ?? err}`)
        }
      }

      if (mountSignal) {
        if (mountSignal.aborted) release()
        else mountSignal.addEventListener('abort', release, { once: true })
      }
      if (typeof toolCtx.effect === 'function') {
        toolCtx.effect(() => release)
      }
    },
  }
}
