/*
 * dsh-niubash — browser entry (classic __ModuleLoader__.load bundle).
 *
 * 1. Immediately checks `/dsh-niubash/api/deps/status` once per session; if
 *    Niubash or fast CLIs (rg/fd/jq) are missing and `promptInstallDeps` is on,
 *    pops up an interactive setup wizard with network notice, live progress bar,
 *    retry support, and completion button.
 * 2. Optionally injects `sidebarRight` to rescue `/c/...` file preview links
 *    on Windows via `/dsh-niubash/api/pathmap`.
 *
 * Must remain a classic browser script with NO `import` / `export` statements.
 */
window.__ModuleLoader__.load({
  id: 'dsh-niubash',
  factory() {
    const PLUGIN_ID = 'dsh-niubash'
    const FILE_PREFIX = 'dsh-resource://file/'
    const PATHMAP_URL = '/dsh-niubash/api/pathmap'
    const DEPS_STATUS_URL = '/dsh-niubash/api/deps/status'
    const DEPS_INSTALL_URL = '/dsh-niubash/api/deps/install'
    const DISMISS_KEY = 'dsh-niubash:deps-dismissed'
    const STYLE_ID = 'dsh-niubash-wizard-style'
    const ROOT_ID = 'dsh-niubash-wizard-root'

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

    function escapeHtml(text) {
      return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
    }

    function statusBadgeMeta(status) {
      switch (status) {
        case 'installed':
          return { text: '已安装', cls: 'ok' }
        case 'done':
          return { text: '安装完成', cls: 'ok' }
        case 'installing':
          return { text: '安装中…', cls: 'busy' }
        case 'queued':
          return { text: '等待中', cls: 'muted' }
        case 'failed':
          return { text: '安装失败', cls: 'err' }
        default:
          return { text: '缺失', cls: 'warn' }
      }
    }

    function detectHostDarkMode() {
      try {
        const html = document.documentElement
        const body = document.body
        if (html && (html.classList.contains('dark') || html.getAttribute('data-theme') === 'dark' || html.getAttribute('data-color-mode') === 'dark')) {
          return true
        }
        if (body && (body.classList.contains('dark') || body.getAttribute('data-theme') === 'dark' || body.getAttribute('data-color-mode') === 'dark')) {
          return true
        }
        if (body && typeof window.getComputedStyle === 'function') {
          const bg = window.getComputedStyle(body).backgroundColor || ''
          const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
          if (m) {
            const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
            if (lum < 128) return true
          }
        }
        if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
          return true
        }
      } catch {
        // ignore
      }
      return false
    }

    function injectWizardStyle() {
      if (document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        #${ROOT_ID} {
          --dn-card-bg: #ffffff;
          --dn-card-border: rgba(0, 0, 0, 0.08);
          --dn-surface-bg: #fafafa;
          --dn-border: #e4e4e7;
          --dn-text: #18181b;
          --dn-muted: #52525b;
          --dn-notice-bg: #fffbeb;
          --dn-notice-text: #92400e;
          --dn-notice-border: #fde68a;
          --dn-complete-bg: #f0fdf4;
          --dn-complete-text: #166534;
          --dn-complete-border: #bbf7d0;
          --dn-cmd-bg: #f4f4f5;
          --dn-cmd-text: #27272a;
          --dn-ghost-bg: #ffffff;
          --dn-ghost-text: #3f3f46;
          --dn-ghost-border: #d4d4d8;
          --dn-track-bg: #e4e4e7;
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(0, 0, 0, 0.5);
          backdrop-filter: blur(4px);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
          padding: 16px;
        }
        #${ROOT_ID} .dn-card {
          width: 100%;
          max-width: 480px;
          border-radius: 14px;
          background: var(--dn-card-bg);
          color: var(--dn-text);
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
          border: 1px solid var(--dn-card-border);
          padding: 20px 22px;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        #${ROOT_ID} .dn-title { font-size: 16px; font-weight: 600; margin: 0; color: var(--dn-text); }
        #${ROOT_ID} .dn-subtitle { font-size: 13px; color: var(--dn-muted); margin: 4px 0 0; }
        #${ROOT_ID} .dn-notice {
          font-size: 12px;
          line-height: 1.5;
          padding: 8px 10px;
          border-radius: 8px;
          background: var(--dn-notice-bg);
          color: var(--dn-notice-text);
          border: 1px solid var(--dn-notice-border);
        }
        #${ROOT_ID} .dn-complete {
          font-size: 13px;
          line-height: 1.5;
          padding: 10px 12px;
          border-radius: 8px;
          background: var(--dn-complete-bg);
          color: var(--dn-complete-text);
          border: 1px solid var(--dn-complete-border);
        }
        #${ROOT_ID} .dn-list {
          border: 1px solid var(--dn-border);
          border-radius: 10px;
          background: var(--dn-surface-bg);
          overflow: hidden;
        }
        #${ROOT_ID} .dn-item {
          padding: 10px 12px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        #${ROOT_ID} .dn-item + .dn-item { border-top: 1px solid var(--dn-border); }
        #${ROOT_ID} .dn-item-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        #${ROOT_ID} .dn-item-name { font-size: 13px; font-weight: 600; color: var(--dn-text); }
        #${ROOT_ID} .dn-item-desc { font-size: 12px; color: var(--dn-muted); }
        #${ROOT_ID} .dn-item-err { font-size: 11px; color: #f87171; word-break: break-word; }
        #${ROOT_ID} .dn-badge {
          font-size: 11px;
          font-weight: 500;
          padding: 2px 8px;
          border-radius: 999px;
          white-space: nowrap;
          flex-shrink: 0;
        }
        #${ROOT_ID} .dn-badge.ok { background: rgba(34, 197, 94, 0.18); color: #22c55e; }
        #${ROOT_ID} .dn-badge.warn { background: rgba(245, 158, 11, 0.2); color: #f59e0b; }
        #${ROOT_ID} .dn-badge.busy { background: rgba(59, 130, 246, 0.2); color: #60a5fa; }
        #${ROOT_ID} .dn-badge.err { background: rgba(239, 68, 68, 0.2); color: #f87171; }
        #${ROOT_ID} .dn-badge.muted { background: rgba(113, 113, 122, 0.2); color: #a1a1aa; }
        #${ROOT_ID} .dn-progress { display: flex; flex-direction: column; gap: 6px; }
        #${ROOT_ID} .dn-progress-meta { display: flex; justify-content: space-between; font-size: 12px; color: var(--dn-muted); }
        #${ROOT_ID} .dn-progress-track {
          width: 100%;
          height: 7px;
          border-radius: 999px;
          background: var(--dn-track-bg);
          overflow: hidden;
        }
        #${ROOT_ID} .dn-progress-bar {
          height: 100%;
          background: #2563eb;
          border-radius: 999px;
          transition: width 0.25s ease;
        }
        #${ROOT_ID} .dn-cmd {
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 11px;
          line-height: 1.5;
          padding: 8px 10px;
          border-radius: 8px;
          background: var(--dn-cmd-bg);
          color: var(--dn-cmd-text);
          border: 1px solid var(--dn-border);
          white-space: pre-wrap;
          word-break: break-all;
          margin: 0;
        }
        #${ROOT_ID} .dn-actions { display: flex; justify-content: flex-end; gap: 8px; }
        #${ROOT_ID} button {
          font-size: 13px;
          font-weight: 500;
          padding: 7px 14px;
          border-radius: 8px;
          cursor: pointer;
          border: 1px solid transparent;
        }
        #${ROOT_ID} button:disabled { opacity: 0.55; cursor: not-allowed; }
        #${ROOT_ID} .dn-btn-primary { background: #2563eb; color: #ffffff; }
        #${ROOT_ID} .dn-btn-primary:hover:not(:disabled) { background: #1d4ed8; }
        #${ROOT_ID} .dn-btn-ghost {
          background: var(--dn-ghost-bg);
          color: var(--dn-ghost-text);
          border-color: var(--dn-ghost-border);
        }
        @media (prefers-color-scheme: dark) {
          #${ROOT_ID} {
            --dn-card-bg: #1c1c1e;
            --dn-card-border: rgba(255, 255, 255, 0.12);
            --dn-surface-bg: rgba(255, 255, 255, 0.04);
            --dn-border: rgba(255, 255, 255, 0.1);
            --dn-text: #f4f4f5;
            --dn-muted: #a1a1aa;
            --dn-notice-bg: rgba(245, 158, 11, 0.14);
            --dn-notice-text: #fcd34d;
            --dn-notice-border: rgba(245, 158, 11, 0.3);
            --dn-complete-bg: rgba(34, 197, 94, 0.14);
            --dn-complete-text: #86efac;
            --dn-complete-border: rgba(34, 197, 94, 0.3);
            --dn-cmd-bg: #111113;
            --dn-cmd-text: #e4e4e7;
            --dn-ghost-bg: rgba(255, 255, 255, 0.06);
            --dn-ghost-text: #e4e4e7;
            --dn-ghost-border: rgba(255, 255, 255, 0.18);
            --dn-track-bg: rgba(255, 255, 255, 0.12);
          }
        }
        #${ROOT_ID}.dn-dark {
          --dn-card-bg: #1c1c1e;
          --dn-card-border: rgba(255, 255, 255, 0.12);
          --dn-surface-bg: rgba(255, 255, 255, 0.04);
          --dn-border: rgba(255, 255, 255, 0.1);
          --dn-text: #f4f4f5;
          --dn-muted: #a1a1aa;
          --dn-notice-bg: rgba(245, 158, 11, 0.14);
          --dn-notice-text: #fcd34d;
          --dn-notice-border: rgba(245, 158, 11, 0.3);
          --dn-complete-bg: rgba(34, 197, 94, 0.14);
          --dn-complete-text: #86efac;
          --dn-complete-border: rgba(34, 197, 94, 0.3);
          --dn-cmd-bg: #111113;
          --dn-cmd-text: #e4e4e7;
          --dn-ghost-bg: rgba(255, 255, 255, 0.06);
          --dn-ghost-text: #e4e4e7;
          --dn-ghost-border: rgba(255, 255, 255, 0.18);
          --dn-track-bg: rgba(255, 255, 255, 0.12);
        }
      `
      document.head.appendChild(style)
    }

    function mountDepsWizard() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return function () {}

      try {
        if (window.sessionStorage && window.sessionStorage.getItem(DISMISS_KEY) === '1') {
          return function () {}
        }
      } catch {
        // ignore storage errors
      }

      let pollTimer = null
      let rootEl = null
      let disposed = false

      const stopPolling = () => {
        if (pollTimer !== null) {
          clearInterval(pollTimer)
          pollTimer = null
        }
      }

      const closeModal = (opts) => {
        stopPolling()
        if (opts && opts.persistDismiss) {
          try {
            window.sessionStorage && window.sessionStorage.setItem(DISMISS_KEY, '1')
          } catch {
            // ignore
          }
        }
        if (rootEl) {
          rootEl.remove()
          rootEl = null
        }
      }

      const fetchStatus = () =>
        fetch(DEPS_STATUS_URL, {
          headers: { accept: 'application/json' },
          cache: 'no-store',
        }).then((res) => (res.ok ? res.json() : null))

      const triggerInstall = (retryFailedOnly) =>
        fetch(DEPS_INSTALL_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ retryFailedOnly: Boolean(retryFailedOnly) }),
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((snap) => {
            if (!snap) return
            renderModal(snap)
            if (snap.state === 'installing') startPolling()
          })
          .catch(() => {})

      const startPolling = () => {
        stopPolling()
        pollTimer = setInterval(() => {
          if (disposed || !rootEl) {
            stopPolling()
            return
          }
          fetchStatus()
            .then((snap) => {
              if (!snap) return
              renderModal(snap)
              if (snap.state !== 'installing') stopPolling()
            })
            .catch(() => {})
        }, 800)
      }

      const renderModal = (snap) => {
        if (disposed || !snap) return
        injectWizardStyle()

        if (!rootEl) {
          rootEl = document.createElement('div')
          rootEl.id = ROOT_ID
          document.body.appendChild(rootEl)
        }
        rootEl.classList.toggle('dn-dark', detectHostDarkMode())

        const items = Array.isArray(snap.items) ? snap.items : []
        const itemsHtml = items.map((it) => {
          const badge = statusBadgeMeta(it.status)
          const errHtml = it.error ? `<div class="dn-item-err">${escapeHtml(it.error)}</div>` : ''
          return `
            <div class="dn-item">
              <div class="dn-item-main">
                <div class="dn-item-name">${escapeHtml(it.label)}</div>
                <div class="dn-item-desc">${escapeHtml(it.description || it.wingetId)}</div>
                ${errHtml}
              </div>
              <span class="dn-badge ${badge.cls}">${badge.text}</span>
            </div>
          `
        }).join('')

        const showProgress = snap.state === 'installing' || snap.state === 'completed' || snap.state === 'partial'
        const prog = snap.progress || {}
        const pct = snap.state === 'completed' ? 100 : Math.max(0, Math.min(100, prog.percent || 0))
        const stepText = snap.state === 'installing'
          ? `正在安装 ${escapeHtml(prog.currentLabel || '组件')}（${prog.done || 0}/${prog.total || 0}）…`
          : snap.state === 'completed'
            ? '全部安装完成'
            : `已完成 ${prog.done || 0}/${prog.total || 0}`

        const progressHtml = showProgress ? `
          <div class="dn-progress">
            <div class="dn-progress-meta">
              <span>${stepText}</span>
              <span>${pct}%</span>
            </div>
            <div class="dn-progress-track">
              <div class="dn-progress-bar" style="width: ${pct}%;"></div>
            </div>
          </div>
        ` : ''

        const completeHtml = snap.state === 'completed'
          ? '<div class="dn-complete">全部组件已安装完成！点击「完成」并重启 DSH 后即可完整使用。</div>'
          : ''

        const showManual = snap.wingetAvailable === false || snap.state === 'failed' || snap.state === 'partial'
        const manualCmds = items
          .filter((it) => it.status === 'missing' || it.status === 'failed')
          .map((it) => it.command)
          .join('\n')
        const manualHtml = showManual && manualCmds
          ? `<pre class="dn-cmd">${escapeHtml(manualCmds)}</pre>`
          : ''

        let actionsHtml = ''
        if (snap.state === 'installing') {
          actionsHtml = '<button class="dn-btn-primary" disabled>安装中…</button>'
        } else if (snap.state === 'completed') {
          actionsHtml = '<button class="dn-btn-primary" data-dn-action="done">完成</button>'
        } else if (snap.state === 'partial' || snap.state === 'failed') {
          actionsHtml = `
            <button class="dn-btn-ghost" data-dn-action="dismiss">关闭</button>
            <button class="dn-btn-primary" data-dn-action="retry">重试失败项</button>
          `
        } else {
          actionsHtml = `
            <button class="dn-btn-ghost" data-dn-action="dismiss">暂不安装</button>
            <button class="dn-btn-primary" data-dn-action="install">一键安装</button>
          `
        }

        rootEl.innerHTML = `
          <div class="dn-card" role="dialog" aria-modal="true" aria-label="DSH Niubash 缺失组件安装">
            <div>
              <h3 class="dn-title">DSH Niubash · 缺失组件安装</h3>
              <p class="dn-subtitle">检测到本机缺少以下组件，是否立即一键安装？</p>
            </div>
            <div class="dn-notice">注意：一键安装通过 winget 从外网拉取安装包，对当前网络环境（需正常访问 GitHub / winget 源）有一定要求。</div>
            <div class="dn-list">${itemsHtml}</div>
            ${progressHtml}
            ${completeHtml}
            ${manualHtml}
            <div class="dn-actions">${actionsHtml}</div>
          </div>
        `

        const bind = (action, fn) => {
          const btn = rootEl.querySelector(`[data-dn-action="${action}"]`)
          if (btn) btn.addEventListener('click', fn)
        }
        bind('install', () => triggerInstall(false))
        bind('retry', () => triggerInstall(true))
        bind('dismiss', () => closeModal({ persistDismiss: true }))
        bind('done', () => closeModal({ persistDismiss: true }))
      }

      fetchStatus()
        .then((snap) => {
          if (disposed || !snap) return
          if (snap.platform === 'win32' && snap.promptEnabled && (!snap.allInstalled || snap.state === 'installing')) {
            renderModal(snap)
            if (snap.state === 'installing') startPolling()
          }
        })
        .catch(() => {})

      return () => {
        disposed = true
        closeModal({ persistDismiss: false })
      }
    }

    function installSidebarRescue(ctx) {
      let pathMap = null
      let loaded = false
      const ensurePathMap = () => {
        if (loaded) return
        loaded = true
        try {
          Promise.resolve(fetch(PATHMAP_URL, { headers: { accept: 'application/json' } }))
            .then((res) => (res && res.ok ? res.json() : null))
            .then((body) => {
              if (body && typeof body === 'object' && typeof body.platform === 'string') {
                pathMap = body
              }
            })
            .catch(() => {})
        } catch {
          // ignore
        }
      }

      const patchSidebar = (sctx) => {
        const sidebar = sctx && sctx.sidebarRight
        if (!sidebar || typeof sidebar.openResource !== 'function') return
        ensurePathMap()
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
        if (sctx && typeof sctx.effect === 'function') {
          sctx.effect(() => () => {
            sidebar.openResource = original
          })
        }
      }

      if (ctx && typeof ctx.inject === 'function') {
        try {
          ctx.inject(['sidebarRight'], patchSidebar)
          return
        } catch {
          // fall through to direct check
        }
      }
      if (ctx && ctx.sidebarRight) {
        patchSidebar(ctx)
      }
    }

    function apply(ctx) {
      // Mount the interactive dependency setup modal immediately without waiting on sidebarRight
      const disposeWizard = mountDepsWizard()
      installSidebarRescue(ctx)

      if (ctx && typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          disposeWizard()
        })
      }
    }

    return { name: PLUGIN_ID, apply }
  },
})
