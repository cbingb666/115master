import { MASTER_BASE_URL } from '@/constants'

export const MAGNET_SCHEME = 'magnet'
export const MAGNET_HANDLER_ORIGIN = 'https://115.com'
export const MAGNET_HANDLER_PATH = '/web/lixian/master/magnet/'
/** 保持与旧版本在 https://115.com 下解析后的模板 URL 完全一致，确保可准确注销老用户注册记录。 */
export const MAGNET_HANDLER_URL = `${MAGNET_HANDLER_ORIGIN}${MAGNET_HANDLER_PATH}?url=%s`
export const MAGNET_PROBE_PARAM = 'x.115master_probe'
export const MAGNET_PROBE_DISPLAY_NAME = '115Master-SelfTest'
export const MAGNET_MIGRATED_QUERY_KEY = 'magnet_migrated'

const PROBE_ID_PATTERN = /^[a-z0-9-]{8,64}$/i

export type MagnetBrowserKind = 'chrome' | 'edge' | 'brave' | 'browser115' | 'firefox' | 'safari' | 'other'
export type MagnetOsKind = 'windows' | 'macos' | 'linux' | 'other'

export interface MagnetEnvironment {
  browser: MagnetBrowserKind
  os: MagnetOsKind
  canRegister: boolean
  canUnregister: boolean
  isSecureOrigin: boolean
  isTopWindow: boolean
}

export type ProtocolActionResult
  = | { status: 'ok' }
    | { status: 'unsupported' }
    | { status: 'invalid-context', reason: 'not-top-window' | 'insecure-context' | 'wrong-origin' }
    | { status: 'failed', error: unknown }

export interface MagnetBrowserGuide {
  browser: MagnetBrowserKind
  label: string
  settingsUrl?: string
  settingsLabel?: string
  supported: boolean
  canUnregister: boolean
  steps: readonly string[]
  unregisterSteps: readonly string[]
}

export interface MagnetOsGuide {
  os: MagnetOsKind
  label: string
  tip: string
}

interface NavigatorLike {
  userAgent?: string
  platform?: string
  userAgentData?: {
    platform?: string
    brands?: ReadonlyArray<{ brand: string }>
  }
  brave?: unknown
  registerProtocolHandler?: (scheme: string, url: string) => void
  unregisterProtocolHandler?: (scheme: string, url: string) => void
}

interface LocationLike {
  origin: string
}

interface EnvironmentOverrides {
  navigator?: NavigatorLike
  location?: LocationLike
  isSecureContext?: boolean
  isTopWindow?: boolean
}

function detectTopWindow(): boolean {
  if (typeof window === 'undefined')
    return false
  try {
    return window === window.top
  }
  catch {
    return false
  }
}

export function detectMagnetBrowser(nav: NavigatorLike): MagnetBrowserKind {
  const ua = nav.userAgent ?? ''
  const brands = nav.userAgentData?.brands?.map(item => item.brand).join(' ') ?? ''
  if (/115Browser/i.test(ua))
    return 'browser115'
  if (/\bEdg(?:A|iOS)?\//i.test(ua) || /\bMicrosoft Edge\b/i.test(brands))
    return 'edge'
  if (/\b(?:Firefox|FxiOS)\//i.test(ua))
    return 'firefox'
  if (nav.brave !== undefined || /\bBrave\b/i.test(brands))
    return 'brave'
  if (/\b(?:(?:Headless)?Chrome|Chromium|CriOS)\//i.test(ua) || /\b(?:Google Chrome|Chromium|HeadlessChrome)\b/i.test(brands))
    return 'chrome'
  if (/\bSafari\//i.test(ua) && !/\bOPR\//i.test(ua))
    return 'safari'
  return 'other'
}

export function detectMagnetOs(nav: NavigatorLike): MagnetOsKind {
  const source = `${nav.userAgentData?.platform ?? ''} ${nav.platform ?? ''} ${nav.userAgent ?? ''}`
  if (/win/i.test(source))
    return 'windows'
  if (/mac|darwin/i.test(source) && !/iphone|ipad|ipod/i.test(source))
    return 'macos'
  if (/linux|x11/i.test(source) && !/android/i.test(source))
    return 'linux'
  return 'other'
}

export function detectMagnetEnvironment(overrides?: EnvironmentOverrides): MagnetEnvironment {
  const nav: NavigatorLike = overrides?.navigator ?? (typeof navigator !== 'undefined' ? navigator as NavigatorLike : {})
  const loc: LocationLike = overrides?.location ?? (typeof window !== 'undefined' ? window.location : { origin: '' })
  const isSecureContext = overrides?.isSecureContext ?? (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false)
  const isTopWindow = overrides?.isTopWindow ?? detectTopWindow()
  const browser = detectMagnetBrowser(nav)
  const os = detectMagnetOs(nav)

  return {
    browser,
    os,
    canRegister: typeof nav.registerProtocolHandler === 'function',
    canUnregister: typeof nav.unregisterProtocolHandler === 'function',
    isSecureOrigin: isSecureContext && loc.origin === MAGNET_HANDLER_ORIGIN,
    isTopWindow,
  }
}

function checkProtocolContext(overrides?: EnvironmentOverrides): ProtocolActionResult | null {
  const isTopWindow = overrides?.isTopWindow ?? detectTopWindow()
  if (!isTopWindow)
    return { status: 'invalid-context', reason: 'not-top-window' }

  const isSecureContext = overrides?.isSecureContext ?? (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false)
  if (!isSecureContext)
    return { status: 'invalid-context', reason: 'insecure-context' }

  const origin = overrides?.location?.origin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  if (origin !== MAGNET_HANDLER_ORIGIN)
    return { status: 'invalid-context', reason: 'wrong-origin' }

  return null
}

function invokeProtocolAction(
  method: 'registerProtocolHandler' | 'unregisterProtocolHandler',
  overrides?: EnvironmentOverrides,
): ProtocolActionResult {
  const nav: NavigatorLike = overrides?.navigator ?? (typeof navigator !== 'undefined' ? navigator as NavigatorLike : {})
  const handler = nav[method]
  if (typeof handler !== 'function')
    return { status: 'unsupported' }

  const contextError = checkProtocolContext(overrides)
  if (contextError)
    return contextError

  try {
    handler.call(nav, MAGNET_SCHEME, MAGNET_HANDLER_URL)
    return { status: 'ok' }
  }
  catch (error) {
    return { status: 'failed', error }
  }
}

/** 必须在用户手势同步回调中调用；严格限定 https://115.com 顶层安全上下文。 */
export function registerMagnetProtocol(overrides?: EnvironmentOverrides): ProtocolActionResult {
  return invokeProtocolAction('registerProtocolHandler', overrides)
}

/** 注销与旧版完全一致的磁力协议模板；Firefox / Safari 等不支持的浏览器返回 unsupported。 */
export function unregisterMagnetProtocol(overrides?: EnvironmentOverrides): ProtocolActionResult {
  return invokeProtocolAction('unregisterProtocolHandler', overrides)
}

export function isMagnetRelayHref(href: string): boolean {
  try {
    const url = new URL(href)
    if (url.origin !== MAGNET_HANDLER_ORIGIN)
      return false
    const normalized = url.pathname.replace(/\/+$/, '')
    return normalized === '/web/lixian/master/magnet'
  }
  catch {
    return false
  }
}

/** 构造不含 xt 哈希的无害探测磁力链，避免被本地 BT 客户端接管时创建垃圾下载任务。 */
export function buildMagnetProbeUri(probeId: string): string {
  return `magnet:?dn=${MAGNET_PROBE_DISPLAY_NAME}&${MAGNET_PROBE_PARAM}=${encodeURIComponent(probeId)}`
}

export function parseMagnetProbeId(rawMagnet: string): string | null {
  if (!/^magnet:\?/i.test(rawMagnet))
    return null
  try {
    const url = new URL(rawMagnet)
    const id = url.searchParams.get(MAGNET_PROBE_PARAM)?.trim()
    if (!id || !PROBE_ID_PATTERN.test(id))
      return null
    return id
  }
  catch {
    return null
  }
}

export function buildMagnetRelayUrl(magnet: string): string {
  return `${MAGNET_HANDLER_ORIGIN}${MAGNET_HANDLER_PATH}?url=${encodeURIComponent(magnet)}`
}

export function buildSpaceOfflineUrl(
  magnet: string,
  options?: { migrated?: boolean, baseUrl?: string },
): string {
  const base = (options?.baseUrl ?? MASTER_BASE_URL).replace(/\/+$/, '')
  const params = new URLSearchParams({ offline_url: magnet })
  if (options?.migrated)
    params.set(MAGNET_MIGRATED_QUERY_KEY, '1')
  return `${base}/#/drive?${params.toString()}`
}

export interface OfflineLandingQuery {
  offlineUrl: string
  migrated: boolean
}

function firstQueryValue(value: unknown): string {
  if (typeof value === 'string')
    return value
  if (Array.isArray(value)) {
    const first = value.find(item => typeof item === 'string')
    return typeof first === 'string' ? first : ''
  }
  return ''
}

export function readOfflineLandingQuery(query: Record<string, unknown>): OfflineLandingQuery | null {
  const offlineUrl = firstQueryValue(query.offline_url).trim()
  if (!offlineUrl)
    return null
  return {
    offlineUrl,
    migrated: firstQueryValue(query[MAGNET_MIGRATED_QUERY_KEY]) === '1',
  }
}

export function stripOfflineLandingQuery<T extends Record<string, unknown>>(
  query: T,
): Omit<T, 'offline_url' | typeof MAGNET_MIGRATED_QUERY_KEY> {
  const { offline_url: _offlineUrl, [MAGNET_MIGRATED_QUERY_KEY]: _migrated, ...rest } = query
  return rest
}

/** 零脚本权限的书签小工具：优先读取当前选中文本或焦点链接中的磁力链，否则弹窗粘贴并直接打开 115Master 离线下载窗口（不受自动接管开关影响）。 */
export function buildMagnetBookmarklet(): string {
  const target = `${MASTER_BASE_URL.replace(/\/+$/, '')}/#/drive?offline_url=`
  const code = `(()=>{const p=/magnet:\\?[^\\s"'<>]+/i;const s=(window.getSelection()?.toString()||'').match(p)?.[0];const a=document.activeElement instanceof HTMLAnchorElement&&p.test(document.activeElement.href)?document.activeElement.href:'';const raw=s||a||window.prompt('粘贴磁力链接以发送到 115Master 离线下载：','')||'';const m=raw.trim().match(p)?.[0];if(!m){if(raw.trim())alert('未识别到有效的 magnet: 链接');return;}window.open(${JSON.stringify(target)}+encodeURIComponent(m),'_blank','noopener');})()`
  return `javascript:${code}`
}

export const MAGNET_BROWSER_GUIDES: readonly MagnetBrowserGuide[] = [
  {
    browser: 'chrome',
    label: 'Chrome',
    settingsUrl: 'chrome://settings/handlers',
    settingsLabel: 'Chrome 协议处理程序设置',
    supported: true,
    canUnregister: true,
    steps: [
      '先排查是否安装了迅雷、Aria2 Explorer、Motrix、BitComet 等浏览器扩展，这类扩展会在网页点击时直接拦截磁力链接。',
      '复制 chrome://settings/handlers 到地址栏打开，确认「网站可以要求处理协议」已开启；如果 115.com 在「不允许处理协议」列表中，先将其删除。',
      '回到本页点击「重新注册」，在地址栏右侧的双菱形图标中点击「允许」，再点击「测试是否生效」确认。',
    ],
    unregisterSteps: [
      '如果仍有磁力链接跳转到 115.com，可复制 chrome://settings/handlers 打开，从 magnet 列表中移除 115.com。',
    ],
  },
  {
    browser: 'edge',
    label: 'Edge',
    settingsUrl: 'edge://settings/content/handlers',
    settingsLabel: 'Edge 协议处理程序设置',
    supported: true,
    canUnregister: true,
    steps: [
      '先排查是否安装了迅雷、Aria2 Explorer、Motrix、BitComet 等浏览器扩展，并在扩展设置中关闭磁力接管。',
      '复制 edge://settings/content/handlers 到地址栏打开，开启「允许网站请求成为协议的默认处理程序」，并移除被阻止的 115.com。',
      '回到本页点击「重新注册」，在地址栏右侧图标中点击「允许」，再点击「测试是否生效」。',
    ],
    unregisterSteps: [
      '复制 edge://settings/content/handlers 打开，在 magnet 列表中移除 115.com。',
    ],
  },
  {
    browser: 'brave',
    label: 'Brave',
    settingsUrl: 'brave://settings/handlers',
    settingsLabel: 'Brave 协议处理程序设置',
    supported: true,
    canUnregister: true,
    steps: [
      '先排查是否安装了下载器扩展（如迅雷、Aria2 Explorer、Motrix）或开启了 Brave 内置 WebTorrent 接管。',
      '复制 brave://settings/handlers 到地址栏打开，允许网站请求处理协议并移除被阻止的 115.com。',
      '回到本页点击「重新注册」，在地址栏右侧确认「允许」后再测试。',
    ],
    unregisterSteps: [
      '复制 brave://settings/handlers 打开，从 magnet 列表中移除 115.com。',
    ],
  },
  {
    browser: 'browser115',
    label: '115 浏览器',
    settingsUrl: 'chrome://settings/handlers',
    settingsLabel: '协议处理程序设置',
    supported: true,
    canUnregister: true,
    steps: [
      '先检查 115 浏览器自身的下载设置，确认浏览器内置磁力接管或下载器扩展未优先拦截 magnet: 链接。',
      '复制 chrome://settings/handlers 到地址栏打开，确认允许网站处理协议并清除被阻止的 115.com。',
      '回到本页点击「重新注册」并确认授权，再点击「测试是否生效」。',
    ],
    unregisterSteps: [
      '复制 chrome://settings/handlers 打开，从 magnet 列表中移除 115.com。',
    ],
  },
  {
    browser: 'firefox',
    label: 'Firefox',
    settingsUrl: 'about:preferences#general',
    settingsLabel: 'Firefox 常规设置',
    supported: true,
    canUnregister: false,
    steps: [
      '先排查是否安装了迅雷、Aria2 Explorer、Motrix 等下载器扩展。',
      '复制 about:preferences#general 到地址栏打开，向下滚动到「应用程序」并搜索 magnet。',
      '将 magnet 的操作设为「使用 115.com」即可始终交给 115Master；若希望与本地 BT 客户端并存，设为「每次询问」。',
    ],
    unregisterSteps: [
      'Firefox 不支持网页自动取消注册。请复制 about:preferences#general 到地址栏打开，在「应用程序 -> magnet」中改回你的本地下载软件或「每次询问」。',
    ],
  },
  {
    browser: 'safari',
    label: 'Safari',
    supported: false,
    canUnregister: false,
    steps: [
      'Safari 未实现网页协议接管接口（navigator.registerProtocolHandler），无法直接接管第三方网页的 magnet: 点击。',
      '可将下方「发送到 115 离线」拖到书签栏使用，或复制磁力链接后在 115Master「离线下载」弹窗点击「粘贴链接」。',
    ],
    unregisterSteps: [
      'Safari 不会注册 115Master 网页协议处理器，无需手动清理。',
    ],
  },
] as const

export const MAGNET_OS_GUIDES: readonly MagnetOsGuide[] = [
  {
    os: 'windows',
    label: 'Windows',
    tip: '安装 qBittorrent、迅雷、BitComet、Motrix 等客户端会改写系统默认 magnet 关联，Chrome / Edge 检测到系统默认变更后会静默取消内部接管。请在 BT 客户端设置中取消「关联 magnet 链接」，或在「Windows 设置 -> 应用 -> 默认应用 -> 按链接类型选择默认值 -> MAGNET」中确认后再回到本页重新注册。',
  },
  {
    os: 'macos',
    label: 'macOS',
    tip: '安装 qBittorrent、Transmission、Motrix、Folx 等桌面客户端会通过系统 Launch Services 接管 magnet:，Chromium 内核浏览器可能随之清空默认网页接管。请在本地 BT 客户端的偏好设置中取消默认磁力链接关联，然后回到本页重新注册。',
  },
  {
    os: 'linux',
    label: 'Linux',
    tip: '若从浏览器外部（如终端或聊天软件）点击磁力链接被其他软件接管，可通过 xdg-mime query default x-scheme-handler/magnet 查看当前系统默认应用；浏览器内点击请按上方浏览器设置核对。',
  },
] as const

export function getBrowserGuide(browser: MagnetBrowserKind): MagnetBrowserGuide {
  return MAGNET_BROWSER_GUIDES.find(item => item.browser === browser) ?? MAGNET_BROWSER_GUIDES[0]!
}

export function getOsGuide(os: MagnetOsKind): MagnetOsGuide {
  return MAGNET_OS_GUIDES.find(item => item.os === os) ?? MAGNET_OS_GUIDES[0]!
}
