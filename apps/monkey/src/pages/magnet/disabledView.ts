import type { MagnetEnvironment, ProtocolActionResult } from './protocol'
import { MASTER_BASE_URL } from '@/constants'
import { resolveStandaloneTheme } from '@/utils/theme'
import { userSettings } from '@/utils/userSettings'
import {
  buildSpaceOfflineUrl,
  detectMagnetEnvironment,
  getBrowserGuide,
  registerMagnetProtocol,
  unregisterMagnetProtocol,
} from './protocol'

export interface MagnetDisabledViewOptions {
  magnet: string
  environment?: MagnetEnvironment
  navigate?: (url: string) => void
  copyText?: (text: string) => Promise<void>
  unregister?: () => ProtocolActionResult
  register?: () => ProtocolActionResult
  onEnable?: () => void
}

export interface MagnetNoticeViewOptions {
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
}

const STANDALONE_STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px 16px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--fg);
    line-height: 1.5;
  }
  body[data-theme="dark"] {
    --bg: #0b0c0f;
    --surface: #16181f;
    --border: rgba(255, 255, 255, 0.1);
    --fg: #f4f5f7;
    --muted: rgba(244, 245, 247, 0.68);
    --code-bg: rgba(255, 255, 255, 0.06);
    --btn-bg: rgba(255, 255, 255, 0.08);
    --btn-hover: rgba(255, 255, 255, 0.14);
    --primary: #3b82f6;
    --primary-hover: #2563eb;
    --primary-fg: #ffffff;
    --status-ok: #34d399;
    --status-warn: #fbbf24;
  }
  body[data-theme="light"] {
    --bg: #f5f6f8;
    --surface: #ffffff;
    --border: rgba(15, 23, 42, 0.1);
    --fg: #111827;
    --muted: rgba(17, 24, 39, 0.66);
    --code-bg: rgba(15, 23, 42, 0.05);
    --btn-bg: rgba(15, 23, 42, 0.06);
    --btn-hover: rgba(15, 23, 42, 0.11);
    --primary: #2563eb;
    --primary-hover: #1d4ed8;
    --primary-fg: #ffffff;
    --status-ok: #059669;
    --status-warn: #d97706;
  }
  .card {
    width: 100%;
    max-width: 560px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 20px;
    padding: 28px;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.16);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.02em;
    margin-bottom: 10px;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    line-height: 1.35;
  }
  p.desc {
    margin: 10px 0 0;
    font-size: 14px;
    color: var(--muted);
  }
  .magnet-box {
    margin: 18px 0 0;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--code-bg);
    border: 1px solid var(--border);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    color: var(--fg);
    word-break: break-all;
    max-height: 96px;
    overflow-y: auto;
  }
  .actions {
    margin-top: 20px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  @media (max-width: 520px) {
    .actions { grid-template-columns: 1fr; }
  }
  button.btn {
    appearance: none;
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 10px 14px;
    font-size: 14px;
    font-weight: 500;
    line-height: 1.3;
    cursor: pointer;
    background: var(--btn-bg);
    color: var(--fg);
    transition: background-color 140ms ease;
  }
  button.btn:hover { background: var(--btn-hover); }
  button.btn-primary {
    background: var(--primary);
    border-color: transparent;
    color: var(--primary-fg);
  }
  button.btn-primary:hover { background: var(--primary-hover); }
  .status {
    margin: 16px 0 0;
    font-size: 13px;
    color: var(--muted);
  }
  .status[data-tone="ok"] { color: var(--status-ok); }
  .status[data-tone="warn"] { color: var(--status-warn); }
  .guide {
    margin-top: 14px;
    padding: 14px;
    border-radius: 12px;
    background: var(--code-bg);
    border: 1px solid var(--border);
    font-size: 13px;
    color: var(--muted);
  }
  .guide p { margin: 0 0 10px; }
  .guide p:last-child { margin-bottom: 0; }
  .guide-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .guide code {
    padding: 4px 8px;
    border-radius: 8px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--fg);
    font-size: 12px;
  }
`

function resolveViewTheme(): 'light' | 'dark' {
  const preferred = userSettings.value.theme
  if (preferred === 'light' || preferred === 'dark')
    return preferred
  return resolveStandaloneTheme()
}

function defaultCopyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText)
    return navigator.clipboard.writeText(text)
  return Promise.reject(new Error('Clipboard API unavailable'))
}

function mountStandaloneCard(title: string): HTMLElement {
  const theme = resolveViewTheme()
  document.title = title
  document.head.replaceChildren()
  const meta = document.createElement('meta')
  meta.name = 'viewport'
  meta.content = 'width=device-width,initial-scale=1'
  const style = document.createElement('style')
  style.textContent = STANDALONE_STYLE
  document.head.append(meta, style)

  document.documentElement.setAttribute('data-theme', theme)
  document.body.setAttribute('data-theme', theme)
  document.body.replaceChildren()

  const main = document.createElement('main')
  main.className = 'card'
  const badge = document.createElement('div')
  badge.className = 'badge'
  badge.textContent = '115Master · 磁力链接助手'
  main.append(badge)
  document.body.append(main)
  return main
}

function createButton(label: string, variant: 'primary' | 'soft', onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = variant === 'primary' ? 'btn btn-primary' : 'btn'
  button.textContent = label
  button.addEventListener('click', onClick)
  return button
}

/** 渲染轻量独立提示页（用于探针确认回退页或无效链接提示，不挂载 Space Vue 应用）。 */
export function renderMagnetNoticeView(options: MagnetNoticeViewOptions): HTMLElement {
  const card = mountStandaloneCard(`${options.title} · 115Master`)
  const heading = document.createElement('h1')
  heading.textContent = options.title
  const desc = document.createElement('p')
  desc.className = 'desc'
  desc.textContent = options.description
  card.append(heading, desc)

  if (options.actionLabel && options.onAction) {
    const actions = document.createElement('div')
    actions.className = 'actions'
    actions.append(createButton(options.actionLabel, 'primary', options.onAction))
    card.append(actions)
  }

  return card
}

/** 当用户已关闭磁力接管但浏览器仍导流到 /magnet/ 时，渲染停用退避页防止假关闭。 */
export function renderMagnetDisabledView(options: MagnetDisabledViewOptions): HTMLElement {
  const env = options.environment ?? detectMagnetEnvironment()
  const guide = getBrowserGuide(env.browser)
  const navigate = options.navigate ?? ((url: string) => window.location.replace(url))
  const copyText = options.copyText ?? defaultCopyText
  const unregister = options.unregister ?? (() => unregisterMagnetProtocol())
  const register = options.register ?? (() => registerMagnetProtocol())

  const card = mountStandaloneCard('已关闭磁力链接接管 · 115Master')

  const heading = document.createElement('h1')
  heading.textContent = '已关闭 115Master 磁力链接接管'

  const desc = document.createElement('p')
  desc.className = 'desc'
  desc.textContent = '浏览器当前仍将 magnet: 链接发送到了 115.com，已停止自动打开离线下载。你可以选择本次操作或彻底取消浏览器接管。'

  const preview = document.createElement('div')
  preview.className = 'magnet-box'
  preview.setAttribute('aria-label', '当前磁力链接')
  preview.textContent = options.magnet

  const status = document.createElement('p')
  status.className = 'status'
  status.setAttribute('role', 'status')
  status.hidden = true

  const guideBox = document.createElement('section')
  guideBox.className = 'guide'
  guideBox.setAttribute('aria-label', '解除浏览器接管指引')
  guideBox.hidden = true

  function setStatus(message: string, tone: 'ok' | 'warn' | 'muted' = 'muted') {
    status.textContent = message
    status.dataset.tone = tone
    status.hidden = false
  }

  function showUnregisterGuide() {
    guideBox.replaceChildren()
    for (const line of guide.unregisterSteps) {
      const p = document.createElement('p')
      p.textContent = line
      guideBox.append(p)
    }
    if (guide.settingsUrl) {
      const row = document.createElement('div')
      row.className = 'guide-row'
      const code = document.createElement('code')
      code.textContent = guide.settingsUrl
      const copyUrlBtn = createButton('复制设置地址', 'soft', () => {
        void copyText(guide.settingsUrl!).then(
          () => setStatus(`已复制 ${guide.settingsUrl}，请粘贴到浏览器地址栏打开。`, 'ok'),
          () => setStatus(`无法自动复制，请手动输入 ${guide.settingsUrl}。`, 'warn'),
        )
      })
      row.append(code, copyUrlBtn)
      guideBox.append(row)
    }
    guideBox.hidden = false
  }

  const actions = document.createElement('div')
  actions.className = 'actions'

  actions.append(
    createButton('仅本次用 115 离线下载', 'primary', () => {
      navigate(buildSpaceOfflineUrl(options.magnet))
    }),
    createButton('复制磁力链接', 'soft', () => {
      void copyText(options.magnet).then(
        () => setStatus('已复制磁力链接，可粘贴到本地下载软件。', 'ok'),
        () => setStatus('无法访问剪贴板，请从上方文本框手动复制链接。', 'warn'),
      )
    }),
    createButton('解除浏览器接管', 'soft', () => {
      const result = unregister()
      const feedbackByStatus: Record<ProtocolActionResult['status'], { message: string, tone: 'ok' | 'warn' }> = {
        'ok': { message: '已向浏览器提交取消接管请求。若后续仍跳到本页，请按下方步骤清理浏览器设置。', tone: 'ok' },
        'unsupported': { message: `${guide.label} 不支持网页自动取消接管，请按下方步骤手动切换。`, tone: 'warn' },
        'invalid-context': { message: '当前页面不在 https://115.com 顶层安全上下文，请按下方步骤在浏览器设置中移除。', tone: 'warn' },
        'failed': { message: '浏览器拒绝了自动取消接管，请按下方步骤手动移除。', tone: 'warn' },
      }
      const feedback = feedbackByStatus[result.status]
      setStatus(feedback.message, feedback.tone)
      showUnregisterGuide()
    }),
    createButton('重新开启此功能', 'soft', () => {
      if (options.onEnable)
        options.onEnable()
      else
        userSettings.value.magnetProtocolMode = 'enabled'
      register()
      navigate(buildSpaceOfflineUrl(options.magnet))
    }),
  )

  card.append(heading, desc, preview, actions, status, guideBox)
  return card
}

export function buildDefaultSpaceUrl(): string {
  return `${MASTER_BASE_URL}/#/drive`
}
