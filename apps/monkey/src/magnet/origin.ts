export type OriginLocation = Pick<Location, 'protocol' | 'hostname'>
export type RouteLocation = Pick<Location, 'protocol' | 'hostname' | 'pathname' | 'search'>

export interface FrameDocumentContext {
  isTopFrame: boolean
  ancestorOrigins?: readonly string[]
  referrer?: string
}

/** 所有 115 站内及子域（均不启用站外磁力检测）。 */
export function is115Site(loc: OriginLocation = location): boolean {
  return loc.protocol === 'https:' && (
    loc.hostname === '115.com'
    || loc.hostname.endsWith('.115.com')
    || loc.hostname === 'dl.115cdn.net'
  )
}

export function is115MobileEntry(loc: Pick<Location, 'protocol' | 'host' | 'pathname' | 'search'> = location): boolean {
  return loc.protocol === 'https:'
    && loc.host === 'm.115.com'
    && loc.pathname === '/'
    && new URLSearchParams(loc.search).getAll('ct').every(value => value === 'index')
}

function httpAncestorOrigins(ctx: FrameDocumentContext): string[] {
  const origins = ctx.ancestorOrigins ?? []
  if (!origins.length)
    return []
  const usable: string[] = []
  for (const value of origins) {
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:')
        usable.push(value)
    }
    catch {}
  }
  return usable
}

function is115UrlLike(value: string): boolean {
  try {
    const url = new URL(value)
    return is115Site({ protocol: url.protocol, hostname: url.hostname })
  }
  catch {
    return false
  }
}

/** 读取当前帧上下文；跨域访问或受限环境读取失败时按子帧/无祖先信息安全降级。 */
export function readFrameDocumentContext(): FrameDocumentContext {
  let isTopFrame = true
  try {
    isTopFrame = window === window.top
  }
  catch {
    isTopFrame = false
  }

  let ancestorOrigins: string[] = []
  try {
    const origins = location.ancestorOrigins
    if (origins)
      ancestorOrigins = Array.from(origins)
  }
  catch {}

  let referrer = ''
  try {
    referrer = document.referrer
  }
  catch {}

  return { isTopFrame, ancestorOrigins, referrer }
}

/** 子帧位于 115 站点之下时沿用 115 站内行为，不挂载站外磁力检测。 */
export function has115AncestorFrame(ctx: FrameDocumentContext): boolean {
  if (ctx.isTopFrame)
    return false
  const origins = httpAncestorOrigins(ctx)
  if (origins.length > 0)
    return origins.some(is115UrlLike)
  return Boolean(ctx.referrer && is115UrlLike(ctx.referrer))
}

/** 提取子帧祖先 http/https 主机名，用于让外层站点的停用规则同样作用于内嵌 iframe。 */
export function frameAncestorHostnames(ctx: FrameDocumentContext): string[] {
  if (ctx.isTopFrame)
    return []
  const origins = httpAncestorOrigins(ctx)
  const sources = origins.length > 0 ? origins : (ctx.referrer ? [ctx.referrer] : [])
  const hosts = new Set<string>()
  for (const value of sources) {
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:')
        hosts.add(url.hostname.toLowerCase())
    }
    catch {}
  }
  return [...hosts]
}

/** 站外磁力检测仅对非 115 的 http/https 文档生效；跨域子帧同样适用，about:/data:/blob: 等上下文排除。 */
export function isOffsiteMagnetDocument(
  loc: OriginLocation = location,
  frame: FrameDocumentContext = readFrameDocumentContext(),
): boolean {
  if (loc.protocol !== 'http:' && loc.protocol !== 'https:')
    return false
  if (is115Site(loc))
    return false
  return !has115AncestorFrame(frame)
}

/** 精确复刻 115Master 站内 14 条应用路由，仅在这些页面加载 bootstrap115 与全局样式。 */
export function is115AppRoute(loc: RouteLocation = location): boolean {
  if (loc.protocol !== 'https:')
    return false

  const { hostname, pathname, search } = loc
  if (hostname === '115.com') {
    if (pathname === '/') {
      return search === ''
        || search.startsWith('?ct')
        || search.startsWith('?aid')
        || search.startsWith('?mode=wangpan')
        || search.startsWith('?mode=search')
        || /^\?.*&mode=(?:wangpan|search)/.test(search)
    }
    if (pathname === '/storage' || pathname.startsWith('/storage/'))
      return true
    if (pathname.startsWith('/web/lixian/master'))
      return true
    return false
  }

  if (hostname === 'dl.115cdn.net') {
    return (pathname === '/video/token' && search === '')
      || pathname.startsWith('/web/lixian/master/magnet/')
  }

  return false
}
