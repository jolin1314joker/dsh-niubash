/**
 * dsh-niubash/inline-tools — Route B per-agent inline tool mounting.
 *
 * - Mounts ONE private Bash executor in `ctx.isolate('shell')`.
 * - Observes each agent's tool face across DSH generations (`getAll` vs `definitions`).
 * - When a Windows session has `pwsh` without `bash`:
 *     1. Registers our single clean `bash` tool (zero extra tools).
 *     2. Hides `pwsh` / `pwsh_persistent` via `tools.restrict` + `tools/pre-execute` deny.
 */

import { debugLog, warnLog } from './log.js'
import { createBashToolModule } from './bash-tool.js'

export const HIDDEN_PWSH_TOOLS = Object.freeze(['pwsh', 'pwsh_persistent'])

function methodOf(obj, key) {
  try {
    const fn = obj?.[key]
    return typeof fn === 'function' ? fn : undefined
  } catch {
    return undefined
  }
}

/**
 * Inspect visible tool names on an agent scope across DSH 0.2.2+ and 0.3+/0.4+.
 * Returns `undefined` when the registry cannot be inspected (never lies with `[]`).
 */
export function observeToolFace(registry, scope) {
  if (!registry) return undefined
  const getAll = methodOf(registry, 'getAll')
  if (getAll) {
    try {
      const items = getAll.call(registry, scope)
      if (!Array.isArray(items)) return undefined
      return items.map((t) => (typeof t === 'string' ? t : t?.name)).filter(Boolean)
    } catch {
      return undefined
    }
  }
  const definitions = methodOf(registry, 'definitions')
  if (definitions) {
    try {
      const items = definitions.call(registry, scope)
      if (!Array.isArray(items)) return undefined
      return items.map((t) => (typeof t === 'string' ? t : t?.name)).filter(Boolean)
    } catch {
      return undefined
    }
  }
  return undefined
}

/**
 * Decide whether this agent should receive our clean `bash` tool and hide `pwsh`.
 */
export function shouldAttachBash(names) {
  if (!Array.isArray(names)) return false
  const hasBash = names.includes('bash')
  const hasPwsh = names.includes('pwsh') || names.includes('pwsh_persistent')
  return hasPwsh && !hasBash
}

export function hiddenPwshDenyReason() {
  return 'pwsh is hidden by dsh-niubash. Use the bash tool instead.'
}

/**
 * Mount the private executor inside an isolated `shell` service scope.
 */
export function mountPrivateExecutor(ctx, ExecutorClass) {
  const isolated = typeof ctx.isolate === 'function' ? ctx.isolate('shell') : ctx
  let instance
  if (typeof isolated?.plugin === 'function') {
    const fiber = isolated.plugin(ExecutorClass)
    instance = fiber?.ctx?.shell ?? fiber?.instance
  }
  if (!instance && typeof ExecutorClass === 'function') {
    instance = new ExecutorClass(isolated, {})
  }
  return instance
}

/**
 * Wire per-agent clean `bash` mounting and `pwsh` hiding.
 */
export function mountInlineTools(ctx, {
  executor,
  toolsModule,
  readBackendLabel = () => 'Niubash',
  readFastCliHint = () => '',
  platform = process.platform,
} = {}) {
  if (platform !== 'win32') return () => {}

  const mounts = new Map()

  const teardown = (agent) => {
    const state = mounts.get(agent)
    if (!state) return
    mounts.delete(agent)
    state.controller.abort()
    try {
      state.unrestrict?.()
    } catch (err) {
      warnLog(`pwsh unrestrict failed: ${err?.message ?? err}`)
    }
    try {
      state.fiber?.dispose?.()
    } catch (err) {
      warnLog(`bash tool fiber dispose failed: ${err?.message ?? err}`)
    }
  }

  const attach = (agent) => {
    if (!agent || mounts.has(agent)) return
    const scope = agent.ctx ?? ctx
    const tools = typeof scope.get === 'function' ? (scope.get('tools') ?? ctx.tools) : (scope.tools ?? ctx.tools)
    if (!tools) return

    const names = observeToolFace(tools, scope)
    if (!shouldAttachBash(names)) {
      debugLog('skipping agent tool face (does not match pwsh-without-bash):', names)
      return
    }

    const controller = new AbortController()
    const mod = createBashToolModule({
      executor,
      toolsModule,
      readBackendLabel,
      readFastCliHint,
      mountSignal: controller.signal,
    })

    let fiber
    if (typeof scope.plugin === 'function') {
      fiber = scope.plugin(mod)
    } else {
      mod.apply(scope)
    }

    let unrestrict
    const restrict = methodOf(tools, 'restrict')
    if (restrict) {
      try {
        unrestrict = restrict.call(tools, { deny: [...HIDDEN_PWSH_TOOLS] })
      } catch (err) {
        warnLog(`tools.restrict failed: ${err?.message ?? err}`)
      }
    }

    mounts.set(agent, { controller, fiber, unrestrict, hidePwsh: true })
    debugLog('attached clean bash tool and hid pwsh for agent')
  }

  const offCreated = ctx.on?.('agent/created', ({ agent } = {}) => attach(agent))
  const offDisposed = ctx.on?.('agent/disposed', ({ agent } = {}) => teardown(agent))
  const offPreExec = ctx.on?.('tools/pre-execute', (exec, next) => {
    const toolName = exec?.toolName ?? exec?.name
    if (HIDDEN_PWSH_TOOLS.includes(toolName)) {
      const state = exec?.agent ? mounts.get(exec.agent) : undefined
      if (state?.hidePwsh) {
        return { denied: true, reason: hiddenPwshDenyReason() }
      }
    }
    return typeof next === 'function' ? next() : undefined
  })

  const disposeAll = () => {
    for (const agent of [...mounts.keys()]) {
      teardown(agent)
    }
    offCreated?.()
    offDisposed?.()
    offPreExec?.()
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll)
  }

  return disposeAll
}
