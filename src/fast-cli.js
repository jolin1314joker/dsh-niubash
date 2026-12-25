/**
 * dsh-niubash/fast-cli — lightweight auto-detection for modern fast CLIs.
 *
 * Probes `rg`, `fd`, `jq`, and `sg` across PATH and active shell usr/bin dirs.
 * Emits at most ONE concise line (~15-25 tokens) to avoid bloating Flash prompts.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const FAST_CLI_SPECS = Object.freeze([
  { id: 'rg', names: ['rg.exe', 'rg'], hint: 'rg (prefer over grep)' },
  { id: 'fd', names: ['fd.exe', 'fd'], hint: 'fd (prefer over find)' },
  { id: 'jq', names: ['jq.exe', 'jq'], hint: 'jq (for JSON)' },
  { id: 'sg', names: ['sg.exe', 'sg'], hint: 'sg (ast-grep)' },
])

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
  }
}

function splitPath(env) {
  const raw = env?.PATH ?? env?.Path ?? env?.path ?? ''
  if (!raw) return []
  return raw
    .split(';')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}

export function detectFastCli({ extraDirs = [], io = defaultIo() } = {}) {
  const dirs = [...extraDirs.filter(Boolean), ...splitPath(io.env)]
  const detected = { rg: false, fd: false, jq: false, sg: false, available: [] }

  for (const spec of FAST_CLI_SPECS) {
    let found = false
    outer: for (const dir of dirs) {
      for (const exe of spec.names) {
        if (io.exists(join(dir, exe))) {
          found = true
          break outer
        }
      }
    }
    detected[spec.id] = found
    if (found) detected.available.push(spec.id)
  }

  return detected
}

/**
 * Format a single concise sentence (~20 tokens) for tool description/context.
 * Returns '' if no fast CLI tools were found.
 */
export function formatFastCliHint(detected) {
  if (!detected || !Array.isArray(detected.available) || detected.available.length === 0) {
    return ''
  }
  const parts = FAST_CLI_SPECS
    .filter((s) => detected[s.id])
    .map((s) => s.hint)
  if (parts.length === 0) return ''
  return `Fast CLI available: ${parts.join(', ')}.`
}
