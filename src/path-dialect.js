/**
 * dsh-niubash/path-dialect — unified Windows <-> POSIX path dialect.
 *
 * Translates `/c/...` <-> `C:/...`, `/mnt/c/...` -> `C:/...`,
 * `/tmp` <-> `%TEMP%`, `~` <-> `%USERPROFILE%`, `/dev/null` <-> `NUL`,
 * and `/usr`, `/bin`, `/etc` <-> `shellRoot` (`NIU_ROOT` for Niubash,
 * Git install root for Git Bash).
 *
 * Strictly gated by `LOCAL_TOOL_ALLOWLIST` (+ optional user `localTools`)
 * so remote/SSH/container/WSL tools always receive untouched arguments.
 */

export const LOCAL_TOOL_ALLOWLIST = Object.freeze([
  'read',
  'write',
  'edit',
  'read_image',
  'glob',
  'grep',
  'present',
  'bash',
  'run_code',
  'pwsh',
])

const VIRTUAL_ROOT_PREFIXES = ['/usr', '/bin', '/etc']

function normSlash(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
}

function normSlashKeepTrailing(p) {
  return String(p ?? '').replace(/\\/g, '/')
}

export function buildTranslateEnv({
  shellRoot = '',
  home = process.env.USERPROFILE ?? process.env.HOME ?? '',
  temp = process.env.TEMP ?? process.env.TMP ?? '',
} = {}) {
  return {
    shellRoot: normSlash(shellRoot),
    home: normSlash(home),
    temp: normSlash(temp),
  }
}

export function isLocalTool(toolName, extraPatterns = []) {
  if (typeof toolName !== 'string' || !toolName) return false
  if (LOCAL_TOOL_ALLOWLIST.includes(toolName)) return true
  const list = Array.isArray(extraPatterns)
    ? extraPatterns
    : String(extraPatterns ?? '')
      .split(/[\s,]+/)
      .filter(Boolean)
  for (const pat of list) {
    const p = String(pat).trim()
    if (!p) continue
    if (p.endsWith('*')) {
      if (toolName.startsWith(p.slice(0, -1))) return true
    } else if (toolName === p) {
      return true
    }
  }
  return false
}

function isUrlLike(s) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)
}

/**
 * Convert a POSIX/MSYS/Niubash path string to Windows forward-slash spelling.
 * Non-matching strings (Windows paths, relative paths, URLs) pass through unchanged.
 */
export function posixToWindows(input, env = {}) {
  if (typeof input !== 'string' || !input) return input
  if (isUrlLike(input)) return input

  // Already a Windows drive path or UNC path
  if (/^[a-zA-Z]:[\\/]/.test(input) || input.startsWith('\\\\')) {
    return input
  }

  // /dev/null -> NUL
  if (input === '/dev/null') return 'NUL'

  // ~ and ~/...
  if (env.home && (input === '~' || input.startsWith('~/'))) {
    return input === '~' ? env.home : `${env.home}${input.slice(1)}`
  }

  // /tmp and /tmp/...
  if (env.temp && (input === '/tmp' || input.startsWith('/tmp/'))) {
    return input === '/tmp' ? env.temp : `${env.temp}${input.slice(4)}`
  }

  // /mnt/<drive>/... -> <DRIVE>:/...
  const mntMatch = input.match(/^\/mnt\/([a-zA-Z])(\/.*)?$/)
  if (mntMatch) {
    const drive = mntMatch[1].toUpperCase()
    const rest = mntMatch[2] ?? '/'
    return `${drive}:${rest}`
  }

  // /<drive> or /<drive>/... -> <DRIVE>:/...
  const driveMatch = input.match(/^\/([a-zA-Z])(\/.*)?$/)
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase()
    const rest = driveMatch[2] ?? '/'
    return `${drive}:${rest}`
  }

  // Virtual shell root prefixes: /usr, /bin, /etc
  if (env.shellRoot) {
    for (const prefix of VIRTUAL_ROOT_PREFIXES) {
      if (input === prefix || input.startsWith(`${prefix}/`)) {
        return `${env.shellRoot}${input}`
      }
    }
  }

  return input
}

/**
 * Convert a Windows path string back to POSIX `/c/...` spelling (or `/tmp/...`).
 */
export function windowsToPosix(input, env = {}) {
  if (typeof input !== 'string' || !input) return input
  if (isUrlLike(input)) return input

  const s = normSlashKeepTrailing(input)

  // Match %TEMP% first so returned temp paths echo as /tmp/...
  if (env.temp) {
    const tempNorm = normSlash(env.temp)
    if (tempNorm) {
      const sLower = s.toLowerCase()
      const tLower = tempNorm.toLowerCase()
      if (sLower === tLower) return '/tmp'
      if (sLower.startsWith(`${tLower}/`)) {
        return `/tmp${s.slice(tempNorm.length)}`
      }
    }
  }

  // NUL -> /dev/null
  if (s.toUpperCase() === 'NUL') return '/dev/null'

  // Drive path: C:/foo -> /c/foo
  const driveMatch = s.match(/^([a-zA-Z]):(\/.*)?$/)
  if (driveMatch) {
    const drive = driveMatch[1].toLowerCase()
    const rest = driveMatch[2] ?? ''
    return rest ? `/${drive}${rest}` : `/${drive}`
  }

  return input
}

/**
 * Split an absolute POSIX/Windows glob pattern like `/c/repo/src/*.ts` into
 * `{ path: 'C:/repo/src', pattern: '*.ts' }`. Returns null if not splittable.
 */
export function splitAbsoluteGlob(pattern, env = {}) {
  if (typeof pattern !== 'string' || !pattern) return null
  const isAbsPosix = /^\/([a-zA-Z]|mnt\/[a-zA-Z]|tmp|usr|bin|etc)(\/|$)/.test(pattern) || pattern.startsWith('~/')
  const isAbsWin = /^[a-zA-Z]:[\\/]/.test(pattern)
  if (!isAbsPosix && !isAbsWin) return null

  const norm = normSlashKeepTrailing(isAbsPosix ? posixToWindows(pattern, env) : pattern)
  const wildcardIdx = norm.search(/[*?\[{]/)
  if (wildcardIdx === -1) return null

  const slashBefore = norm.lastIndexOf('/', wildcardIdx)
  if (slashBefore < 2) return null

  const base = norm.slice(0, slashBefore)
  const rel = norm.slice(slashBefore + 1)
  if (!base || !rel) return null
  return { path: base, pattern: rel }
}

/**
 * Translate tool input arguments for local allowlisted tools.
 * Leaves `bash.command` untouched (Bash speaks POSIX natively).
 */
export function translateToolArgs(toolName, args, env = {}, extraLocalTools = []) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args
  if (!isLocalTool(toolName, extraLocalTools)) return args

  const out = { ...args }

  for (const key of ['file_path', 'path', 'workdir']) {
    if (typeof out[key] === 'string') {
      out[key] = posixToWindows(out[key], env)
    }
  }

  if (toolName === 'present' && Array.isArray(out.files)) {
    out.files = out.files.map((item) => {
      if (item && typeof item === 'object' && typeof item.path === 'string') {
        return { ...item, path: posixToWindows(item.path, env) }
      }
      return item
    })
  }

  if (toolName === 'glob' && typeof out.pattern === 'string') {
    const split = splitAbsoluteGlob(out.pattern, env)
    if (split && !out.path) {
      out.path = split.path
      out.pattern = split.pattern
    }
  }

  return out
}

/**
 * Translate metadata paths in successful tool results back to `/c/...`.
 * Never touches file contents or error results.
 */
export function translateToolResult(toolName, result, env = {}, extraLocalTools = []) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result
  if (result.isError || result.error) return result
  if (!isLocalTool(toolName, extraLocalTools)) return result

  const out = { ...result }

  if (typeof out.path === 'string') {
    out.path = windowsToPosix(out.path, env)
  }

  if (Array.isArray(out.paths)) {
    out.paths = out.paths.map((p) => (typeof p === 'string' ? windowsToPosix(p, env) : p))
  }

  if (Array.isArray(out.matches)) {
    out.matches = out.matches.map((m) =>
      m && typeof m === 'object' && typeof m.path === 'string'
        ? { ...m, path: windowsToPosix(m.path, env) }
        : m,
    )
  }

  if (toolName === 'present' && Array.isArray(out.files)) {
    out.files = out.files.map((f) =>
      f && typeof f === 'object' && typeof f.path === 'string'
        ? { ...f, path: windowsToPosix(f.path, env) }
        : f,
    )
  }

  return out
}

/**
 * Rewrite inline Windows drive paths (`C:\foo\bar` or `C:/foo/bar`) in prompt text.
 */
export function rewritePromptPaths(text, env = {}) {
  if (typeof text !== 'string' || !text) return text
  return text.replace(/(?<![a-zA-Z0-9_:])([a-zA-Z]):[\\/]([^\s"'`<>|;,)\]]*)/g, (match) => {
    return windowsToPosix(match, env)
  })
}
