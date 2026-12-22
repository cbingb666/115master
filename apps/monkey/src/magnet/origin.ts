export type OriginLocation = Pick<Location, 'protocol' | 'hostname'>
export type RouteLocation = Pick<Location, 'protocol' | 'hostname' | 'pathname' | 'search'>

/** 所有 115 站内及子域（均不启用站外磁力检测）。 */
export function is115Site(loc: OriginLocation = location): boolean {
  return loc.protocol === 'https:' && (
    loc.hostname === '115.com'
    || loc.hostname.endsWith('.115.com')
    || loc.hostname === 'dl.115cdn.net'
  )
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
