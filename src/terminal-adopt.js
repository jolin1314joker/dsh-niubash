/**
 * dsh-niubash/terminal-adopt — optional sidebar terminal adoption.
 *
 * Uses the host's official `configEditor` API (`configuration()` + `edit()`).
 * Never overwrites a shell explicitly chosen by the user.
 */

import { debugLog, warnLog } from './log.js'

export const TERMINAL_ROW_ID = 'terminal-controller'

export function terminalProfileFor(resolved) {
  if (!resolved?.ok || !resolved.path) return null
  if (resolved.backend === 'niubash') {
    return { path: resolved.path, name: 'Niubash', args: ['-i'] }
  }
  return { path: resolved.path, name: 'Git Bash', args: ['-i'] }
}

export function planTerminalAdopt({ platform, enabled, resolved, currentShell }) {
  if (platform !== 'win32') return { action: 'skip', reason: 'non-windows' }
  if (!enabled) return { action: 'skip', reason: 'disabled' }
  const profile = terminalProfileFor(resolved)
  if (!profile) return { action: 'skip', reason: 'no-verified-shell' }
  if (currentShell && currentShell.path) {
    return { action: 'skip', reason: 'user-configured', current: currentShell }
  }
  return { action: 'adopt', shell: profile }
}

export async function adoptTerminalShell(editor, { platform, enabled, resolved }) {
  if (!editor || typeof editor.configuration !== 'function' || typeof editor.edit !== 'function') {
    return { status: 'unavailable' }
  }
  const rows = await editor.configuration()
  const entry = Array.isArray(rows) ? rows.find((r) => r?.id === TERMINAL_ROW_ID) : undefined
  if (!entry) return { status: 'missing-row' }

  const currentShell = entry.config?.shell
  const plan = planTerminalAdopt({ platform, enabled, resolved, currentShell })
  if (plan.action !== 'adopt') {
    return { status: 'skipped', reason: plan.reason }
  }

  await editor.edit(entry, { shell: plan.shell })
  debugLog(`sidebar terminal switched to ${plan.shell.name}: ${plan.shell.path}`)
  return { status: 'adopted', shell: plan.shell }
}

export function mountTerminalAdopt(ctx, {
  isEnabled = () => true,
  readResolved = () => ({ ok: false }),
  platform = process.platform,
} = {}) {
  if (platform !== 'win32' || typeof ctx.inject !== 'function') return

  ctx.inject(['configEditor'], (editorCtx) => {
    void adoptTerminalShell(editorCtx.configEditor, {
      platform,
      enabled: isEnabled(),
      resolved: readResolved(),
    }).catch((err) => {
      warnLog(`terminal adoption failed: ${err?.message ?? err}`)
    })
  })
}
