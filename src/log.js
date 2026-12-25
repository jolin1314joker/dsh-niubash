/**
 * dsh-niubash/log — quiet-by-default logging.
 * Healthy lifecycle logs stay silent unless DSH_NIUBASH_DEBUG=1.
 * Warnings and errors always print to stderr.
 */

export const TAG = '[dsh-niubash]'

export function isDebugEnabled() {
  return process.env.DSH_NIUBASH_DEBUG === '1'
}

export function debugLog(...args) {
  if (isDebugEnabled()) {
    console.log(TAG, ...args)
  }
}

export function warnLog(...args) {
  console.warn(TAG, ...args)
}

export function errorLog(...args) {
  console.error(TAG, ...args)
}
