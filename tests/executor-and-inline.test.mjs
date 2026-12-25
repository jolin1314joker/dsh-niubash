import test from 'node:test'
import assert from 'node:assert/strict'

import { createExecutorClass } from '../src/shell.js'
import { buildBashDescription } from '../src/bash-tool.js'
import {
  mountInlineTools,
  observeToolFace,
  shouldAttachBash,
} from '../src/inline-tools.js'

class MockBaseExecutor {
  constructor(ctx, config = {}) {
    this.ctx = ctx
    this.config = config
    this.calls = []
  }

  async executeArgv(spec, argv) {
    this.calls.push({ spec, argv })
    return {
      result: async () => ({ stdout: 'ok', stderr: '', exitCode: 0 }),
    }
  }
}

test('executor runs niubash argv, injects NIU_ROOT and git autocrlf=input', async () => {
  const ExecutorClass = createExecutorClass(MockBaseExecutor, null, {
    platform: 'win32',
    readSettings: () => ({ shellBackend: 'niubash', allowUnconfined: false }),
    resolveFn: () => ({
      ok: true,
      backend: 'niubash',
      path: 'C:/Niubash/niu.exe',
      root: 'C:/Niubash/winuxcmd',
    }),
  })

  const exec = new ExecutorClass({}, {})
  const handle = await exec.execute({
    command: 'echo hi',
    sandboxPolicy: { mode: 'danger-full-access' },
  })
  const res = await handle.result()

  assert.equal(exec.calls.length, 1)
  assert.deepEqual(exec.calls[0].argv, ['C:/Niubash/niu.exe', '-c', 'echo hi'])
  assert.equal(exec.calls[0].spec.dshEnv.NIU_ROOT, 'C:/Niubash/winuxcmd')
  assert.equal(exec.calls[0].spec.dshEnv.GIT_CONFIG_VALUE_0, 'input')
  assert.equal(res.sandbox.backend, 'niubash')
  assert.equal(res.sandbox.mode, 'danger-full-access')
})

test('executor is fail-closed on Windows restricted modes unless allowUnconfined=true', async () => {
  let allowUnconfined = false
  const ExecutorClass = createExecutorClass(MockBaseExecutor, null, {
    platform: 'win32',
    readSettings: () => ({ allowUnconfined }),
    resolveFn: () => ({
      ok: true,
      backend: 'niubash',
      path: 'C:/Niubash/niu.exe',
      root: 'C:/Niubash/winuxcmd',
    }),
  })

  const exec = new ExecutorClass({}, {})
  await assert.rejects(
    () => exec.execute({ command: 'ls', sandboxPolicy: { mode: 'workspace-write' } }),
    (err) => err.code === 'SANDBOX_UNAVAILABLE',
  )
  await assert.rejects(
    () => exec.execute({ command: 'ls', sandboxPolicy: { mode: 'read-only' } }),
    (err) => err.code === 'SANDBOX_UNAVAILABLE',
  )
  assert.equal(exec.calls.length, 0)

  allowUnconfined = true
  const handle = await exec.execute({ command: 'ls', sandboxPolicy: { mode: 'workspace-write' } })
  const res = await handle.result()
  assert.equal(res.sandbox.enforcement, 'unconfined')
  assert.equal(exec.calls.length, 1)
})

test('observeToolFace supports both getAll (0.3+) and definitions (0.2.2) registries', () => {
  assert.deepEqual(observeToolFace({ getAll: () => [{ name: 'pwsh' }, { name: 'read' }] }, {}), ['pwsh', 'read'])
  assert.deepEqual(observeToolFace({ definitions: () => [{ name: 'bash' }] }, {}), ['bash'])
  assert.equal(observeToolFace({}, {}), undefined)

  assert.equal(shouldAttachBash(['pwsh', 'read']), true)
  assert.equal(shouldAttachBash(['pwsh', 'bash', 'read']), false)
  assert.equal(shouldAttachBash(['read', 'edit']), false)
})

test('mountInlineTools registers ONLY bash, hides pwsh, denies pwsh execution, and cleans up', () => {
  const registered = []
  let restricted = null
  const handlers = new Map()
  const agent = { ctx: null }

  const tools = {
    getAll: () => [{ name: 'pwsh' }, { name: 'read' }],
    register: (def) => {
      registered.push(def)
      return () => {
        const idx = registered.indexOf(def)
        if (idx >= 0) registered.splice(idx, 1)
      }
    },
    restrict: (opts) => {
      restricted = opts
      return () => {
        restricted = null
      }
    },
  }

  const ctx = {
    tools,
    on: (event, fn) => {
      handlers.set(event, fn)
      return () => handlers.delete(event)
    },
    effect: () => {},
  }
  agent.ctx = ctx

  const dispose = mountInlineTools(ctx, {
    platform: 'win32',
    executor: { execute: async () => ({ result: async () => ({ stdout: 'ok', exitCode: 0 }) }) },
    toolsModule: { defineTool: (d) => d },
    readBackendLabel: () => 'Niubash',
    readFastCliHint: () => 'Fast CLI available: rg (prefer over grep).',
  })

  handlers.get('agent/created')({ agent })
  assert.deepEqual(registered.map((t) => t.name), ['bash'])
  assert.deepEqual(restricted, { deny: ['pwsh', 'pwsh_persistent'] })
  assert.match(registered[0].description, /Niubash/)
  assert.match(registered[0].description, /Fast CLI available: rg/)

  const denyRes = handlers.get('tools/pre-execute')({ agent, toolName: 'pwsh' }, () => 'allowed')
  assert.equal(denyRes.denied, true)

  const allowRes = handlers.get('tools/pre-execute')({ agent, toolName: 'read' }, () => 'allowed')
  assert.equal(allowRes, 'allowed')

  dispose()
  assert.equal(registered.length, 0)
  assert.equal(restricted, null)
})

test('buildBashDescription stays concise and omits fast CLI line when empty', () => {
  const desc = buildBashDescription({ backendLabel: 'Git Bash', fastCliHint: '' })
  assert.match(desc, /Git Bash/)
  assert.doesNotMatch(desc, /Fast CLI/)
})
