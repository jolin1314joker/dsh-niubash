import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildTranslateEnv,
  isLocalTool,
  posixToWindows,
  rewritePromptPaths,
  splitAbsoluteGlob,
  translateToolArgs,
  translateToolResult,
  windowsToPosix,
} from '../src/path-dialect.js'

const niuEnv = buildTranslateEnv({
  shellRoot: 'C:/Users/Dev/AppData/Local/Programs/Niubash/winuxcmd',
  home: 'C:/Users/Dev',
  temp: 'C:/Users/Dev/AppData/Local/Temp',
})

test('posixToWindows converts drive, /mnt, ~, /tmp, /dev/null, and virtual shell root', () => {
  assert.equal(posixToWindows('/c/Users/Dev/app.js', niuEnv), 'C:/Users/Dev/app.js')
  assert.equal(posixToWindows('/mnt/d/repo', niuEnv), 'D:/repo')
  assert.equal(posixToWindows('~', niuEnv), 'C:/Users/Dev')
  assert.equal(posixToWindows('~/docs/a.md', niuEnv), 'C:/Users/Dev/docs/a.md')
  assert.equal(posixToWindows('/tmp/out.log', niuEnv), 'C:/Users/Dev/AppData/Local/Temp/out.log')
  assert.equal(posixToWindows('/dev/null', niuEnv), 'NUL')
  assert.equal(posixToWindows('/usr/bin/grep', niuEnv), 'C:/Users/Dev/AppData/Local/Programs/Niubash/winuxcmd/usr/bin/grep')
  // Pass-through cases
  assert.equal(posixToWindows('C:/already/win.txt', niuEnv), 'C:/already/win.txt')
  assert.equal(posixToWindows('src/relative.js', niuEnv), 'src/relative.js')
  assert.equal(posixToWindows('https://example.com/c/foo', niuEnv), 'https://example.com/c/foo')
})

test('windowsToPosix maps temp back to /tmp and drive paths back to /c/...', () => {
  assert.equal(windowsToPosix('C:\\Users\\Dev\\app.js', niuEnv), '/c/Users/Dev/app.js')
  assert.equal(windowsToPosix('C:/Users/Dev/AppData/Local/Temp/a.txt', niuEnv), '/tmp/a.txt')
  assert.equal(windowsToPosix('NUL', niuEnv), '/dev/null')
  assert.equal(windowsToPosix('D:\\code\\pkg', niuEnv), '/d/code/pkg')
})

test('local tool allowlist protects remote/SSH/container tools', () => {
  assert.equal(isLocalTool('read'), true)
  assert.equal(isLocalTool('glob'), true)
  assert.equal(isLocalTool('ssh_exec'), false)
  assert.equal(isLocalTool('team_read', ['team_*']), true)

  const remoteArgs = { path: '/etc/nginx/nginx.conf' }
  assert.deepEqual(translateToolArgs('ssh_read', remoteArgs, niuEnv), remoteArgs)

  const localArgs = { file_path: '/c/repo/index.js', command: 'echo /c/repo' }
  assert.deepEqual(translateToolArgs('read', localArgs, niuEnv), {
    file_path: 'C:/repo/index.js',
    command: 'echo /c/repo',
  })
})

test('glob absolute pattern is split into path + relative pattern', () => {
  assert.deepEqual(splitAbsoluteGlob('/c/repo/src/**/*.mjs', niuEnv), {
    path: 'C:/repo/src',
    pattern: '**/*.mjs',
  })

  const translated = translateToolArgs('glob', { pattern: '/d/proj/src/*.ts' }, niuEnv)
  assert.deepEqual(translated, { path: 'D:/proj/src', pattern: '*.ts' })
})

test('translateToolResult rewrites metadata paths without touching content or errors', () => {
  const okRes = {
    path: 'C:\\repo\\a.js',
    content: 'const p = "C:\\\\keep\\\\literal"',
    paths: ['D:\\repo\\b.js'],
    matches: [{ path: 'C:\\Users\\Dev\\AppData\\Local\\Temp\\t.log', line: 3 }],
  }
  const out = translateToolResult('grep', okRes, niuEnv)
  assert.equal(out.path, '/c/repo/a.js')
  assert.equal(out.content, okRes.content)
  assert.deepEqual(out.paths, ['/d/repo/b.js'])
  assert.equal(out.matches[0].path, '/tmp/t.log')

  const errRes = { isError: true, path: 'C:\\repo\\missing.js' }
  assert.deepEqual(translateToolResult('read', errRes, niuEnv), errRes)
})

test('rewritePromptPaths converts inline Windows absolute paths', () => {
  const prompt = 'Workspace root is C:\\Users\\Dev\\project and temp is D:/tmp/work.'
  assert.equal(
    rewritePromptPaths(prompt, niuEnv),
    'Workspace root is /c/Users/Dev/project and temp is /d/tmp/work.',
  )
})
