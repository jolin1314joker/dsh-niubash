/**
 * dsh-niubash/dialect-hooks — minimal unified POSIX path dialect hooks.
 *
 * Active only on Windows when `posixPaths` is enabled.
 * Strictly translates ONLY local allowlisted tools (+ optional user `localTools`).
 */

import {
  rewritePromptPaths,
  translateToolArgs,
  translateToolResult,
} from './path-dialect.js'

const CONTEXT_NAME = 'dsh-niubash:path-dialect'
const CONTEXT_ORDER = 126

export function dialectContextSentence(backendLabel = 'Niubash') {
  return `Shell is ${backendLabel} on Windows. Use POSIX drive paths (/c/..., /tmp, ~); local file tools accept them directly while remote/container tools receive untouched paths.`
}

export function mountDialect(ctx, {
  isEnabled = () => true,
  readEnv = () => ({}),
  readExtraLocalTools = () => [],
  readBackendLabel = () => 'Niubash',
  platform = process.platform,
} = {}) {
  if (platform !== 'win32') return () => {}

  const disposers = []

  // Contribute DSH_PATH_DIALECT=posix fact to shellEnv if available
  if (typeof ctx.inject === 'function') {
    ctx.inject(['shellEnv'], (envCtx) => {
      if (typeof envCtx.shellEnv?.register === 'function') {
        const d = envCtx.shellEnv.register('DSH_PATH_DIALECT', () => (isEnabled() ? 'posix' : undefined))
        if (typeof envCtx.effect === 'function' && typeof d === 'function') {
          envCtx.effect(() => d)
        }
      }
    })

    ctx.inject(['systemPrompt'], (pctx) => {
      if (typeof pctx.systemPrompt?.context === 'function') {
        const d = pctx.systemPrompt.context({
          name: CONTEXT_NAME,
          order: CONTEXT_ORDER,
          text: () => (isEnabled() ? dialectContextSentence(readBackendLabel()) : ''),
        })
        if (typeof pctx.effect === 'function' && typeof d === 'function') {
          pctx.effect(() => d)
        }
      }
    })
  }

  // Rewrite Windows absolute paths inside assembled system prompt text
  const offAssemble = ctx.on?.('system-prompt/assemble', (assembly, _ctx, next) => {
    if (isEnabled() && assembly && typeof assembly === 'object') {
      const env = readEnv()
      if (Array.isArray(assembly.sections)) {
        assembly.sections = assembly.sections.map((s) =>
          s && typeof s.text === 'string' ? { ...s, text: rewritePromptPaths(s.text, env) } : s,
        )
      }
      if (Array.isArray(assembly.contexts)) {
        assembly.contexts = assembly.contexts.map((c) =>
          c && typeof c.text === 'string' ? { ...c, text: rewritePromptPaths(c.text, env) } : c,
        )
      }
    }
    return typeof next === 'function' ? next() : assembly
  })
  if (typeof offAssemble === 'function') disposers.push(offAssemble)

  // Translate local tool input paths (/c/... -> C:/...)
  const offExec = ctx.on?.('tools/execute', (exec, next) => {
    if (isEnabled() && exec && typeof exec === 'object') {
      const toolName = exec.toolName ?? exec.name
      if (exec.args && typeof exec.args === 'object') {
        exec.args = translateToolArgs(toolName, exec.args, readEnv(), readExtraLocalTools())
      }
    }
    return typeof next === 'function' ? next() : undefined
  })
  if (typeof offExec === 'function') disposers.push(offExec)

  // Translate successful local tool metadata paths back to /c/...
  const offPost = ctx.on?.('tools/post-execute', (exec, result, next) => {
    let updated = result
    if (isEnabled() && exec && typeof exec === 'object' && result && typeof result === 'object') {
      const toolName = exec.toolName ?? exec.name
      updated = translateToolResult(toolName, result, readEnv(), readExtraLocalTools())
    }
    return typeof next === 'function' ? next(updated) : updated
  })
  if (typeof offPost === 'function') disposers.push(offPost)

  const dispose = () => {
    for (const d of disposers) {
      try {
        d?.()
      } catch {
        // ignore
      }
    }
    disposers.length = 0
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => dispose)
  }
  return dispose
}
