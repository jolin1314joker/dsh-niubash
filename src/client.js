/**
 * dsh-niubash/client — minimal browser entry (~65 lines).
 *
 * Fetches `/dsh-niubash/api/pathmap` once and wraps
 * `ctx.sidebarRight.openResource` on Windows so `/c/...` file links open
 * properly in DSH's native document preview sidebar.
 */

const FILE_PREFIX = 'dsh-resource://file/'
const PATHMAP_URL = 'dsh-niubash/api/pathmap'

export const name = 'dsh-niubash-client'
export const inject = ['sidebarRight']

function convertPosixFileUri(uri, pathMap) {
  if (!pathMap || pathMap.platform !== 'win32' || typeof uri !== 'string') return uri
  if (!uri.startsWith(FILE_PREFIX)) return uri

  const rawPath = decodeURIComponent(uri.slice(FILE_PREFIX.length))
  if (/^[a-zA-Z]:[\\/]/.test(rawPath)) return uri

  let target = rawPath
  const driveMatch = rawPath.match(/^\/([a-zA-Z])(\/.*)?$/)
  const mntMatch = rawPath.match(/^\/mnt\/([a-zA-Z])(\/.*)?$/)

  if (mntMatch) {
    target = `${mntMatch[1].toUpperCase()}:${mntMatch[2] ?? '/'}`
  } else if (driveMatch) {
    target = `${driveMatch[1].toUpperCase()}:${driveMatch[2] ?? '/'}`
  } else if (pathMap.temp && (rawPath === '/tmp' || rawPath.startsWith('/tmp/'))) {
    target = `${pathMap.temp.replace(/\/+$/, '')}${rawPath.slice(4)}`
  } else if (pathMap.home && (rawPath === '~' || rawPath.startsWith('~/'))) {
    target = `${pathMap.home.replace(/\/+$/, '')}${rawPath.slice(1)}`
  } else if (pathMap.shellRoot && /^\/(usr|bin|etc)(\/|$)/.test(rawPath)) {
    target = `${pathMap.shellRoot.replace(/\/+$/, '')}${rawPath}`
  } else {
    return uri
  }

  return `${FILE_PREFIX}${target}`
}

export function apply(ctx) {
  let pathMap = null

  try {
    void Promise.resolve(fetch(PATHMAP_URL, { headers: { accept: 'application/json' } }))
      .then((res) => (res && res.ok ? res.json() : null))
      .then((body) => {
        if (body && typeof body === 'object' && typeof body.platform === 'string') {
          pathMap = body
        }
      })
      .catch(() => {})
  } catch {
    // non-browser or offline
  }

  const sidebar = ctx?.sidebarRight
  if (!sidebar || typeof sidebar.openResource !== 'function') return

  const original = sidebar.openResource.bind(sidebar)
  sidebar.openResource = function openResourcePatched(resource, ...rest) {
    if (pathMap && pathMap.platform === 'win32') {
      if (typeof resource === 'string') {
        return original(convertPosixFileUri(resource, pathMap), ...rest)
      }
      if (resource && typeof resource === 'object' && typeof resource.uri === 'string') {
        return original({ ...resource, uri: convertPosixFileUri(resource.uri, pathMap) }, ...rest)
      }
    }
    return original(resource, ...rest)
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      sidebar.openResource = original
    })
  }
}
