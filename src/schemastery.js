/**
 * dsh-niubash/schemastery — resolve a `@deepseek-ai/schemastery` copy
 * that supports `.volatile()`, matching `@deepseek-ai/dsh-bash-sandbox`.
 *
 * Prevents `TypeError: config.timeoutMs.get is not a function` when a hoisted
 * profile resolves an older schemastery copy without `.volatile()`.
 */

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { debugLog, warnLog } from './log.js'

export const SCHEMASTERY_PEER = '@deepseek-ai/schemastery'
export const SCHEMASTERY_PARENT = '@deepseek-ai/dsh-bash-sandbox'

export function resolveFrom(base, specifier) {
  try {
    return createRequire(base).resolve(specifier)
  } catch {
    return ''
  }
}

export function hasVolatileSupport(mod) {
  try {
    const z = mod?.default ?? mod
    if (!z || typeof z.string !== 'function') return false
    const field = z.string()
    return typeof field?.volatile === 'function'
  } catch {
    return false
  }
}

function unwrapSchemaModule(mod) {
  if (!mod) return undefined
  if (typeof mod.object === 'function' && typeof mod.string === 'function') return mod
  if (mod.default && typeof mod.default.object === 'function' && typeof mod.default.string === 'function') {
    return mod.default
  }
  return undefined
}

/**
 * Load the best usable schemastery instance.
 * Returns `{ z, source, volatile }` where `z` may be `undefined` in bare unit-test runs.
 */
export async function loadSchemastery({ baseUrl = import.meta.url, importFn = (u) => import(u) } = {}) {
  // 1. Try our own resolution first
  const ownPath = resolveFrom(baseUrl, SCHEMASTERY_PEER)
  if (ownPath) {
    try {
      const mod = await importFn(pathToFileURL(ownPath).href)
      if (hasVolatileSupport(mod)) {
        debugLog(`schemastery resolved from own peer: ${ownPath}`)
        return { z: unwrapSchemaModule(mod), source: ownPath, volatile: true }
      }
    } catch {
      // fall through to host resolution
    }
  }

  // 2. Try resolving alongside @deepseek-ai/dsh-bash-sandbox
  const parentPath = resolveFrom(baseUrl, SCHEMASTERY_PARENT)
  if (parentPath) {
    const hostSchemaPath = resolveFrom(parentPath, SCHEMASTERY_PEER)
    if (hostSchemaPath) {
      try {
        const mod = await importFn(pathToFileURL(hostSchemaPath).href)
        if (hasVolatileSupport(mod)) {
          debugLog(`schemastery resolved from host sandbox peer: ${hostSchemaPath}`)
          return { z: unwrapSchemaModule(mod), source: hostSchemaPath, volatile: true }
        }
        warnLog(`schemastery at ${hostSchemaPath} lacks .volatile() support`)
        return { z: unwrapSchemaModule(mod), source: hostSchemaPath, volatile: false }
      } catch (err) {
        warnLog(`failed to load host schemastery from ${hostSchemaPath}: ${err?.message ?? err}`)
      }
    }
  }

  // 3. Fallback: try own copy even without volatile()
  if (ownPath) {
    try {
      const mod = await importFn(pathToFileURL(ownPath).href)
      warnLog(`schemastery at ${ownPath} lacks .volatile(); volatile fields will be plain`)
      return { z: unwrapSchemaModule(mod), source: ownPath, volatile: false }
    } catch {
      // ignore
    }
  }

  return { z: undefined, source: '', volatile: false }
}
