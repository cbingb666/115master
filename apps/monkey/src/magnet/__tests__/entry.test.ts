// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootstrapOffsiteMagnet, resetOffsiteMagnetForTest } from '../entry'
import { resetNativesForTest } from '../natives'
import { is115AppRoute, is115Site, isOffsiteMagnetDocument } from '../origin'

const gm = vi.hoisted(() => ({
  getValue: vi.fn(),
  registerMenu: vi.fn(),
  addListener: vi.fn(),
}))

vi.mock('$', () => ({
  GM_getValue: gm.getValue,
  GM_setValue: vi.fn(),
  GM_deleteValue: vi.fn(),
  GM_registerMenuCommand: gm.registerMenu,
  GM_unregisterMenuCommand: vi.fn(),
  GM_addValueChangeListener: gm.addListener,
  GM_removeValueChangeListener: vi.fn(),
  GM_xmlhttpRequest: vi.fn(),
  GM_setClipboard: vi.fn(),
}))

function toRoute(href: string) {
  const url = new URL(href)
  return { protocol: url.protocol, hostname: url.hostname, pathname: url.pathname, search: url.search }
}

describe('offsite magnet entry frame boundaries and 115 route boundaries', () => {
  afterEach(() => {
    resetOffsiteMagnetForTest()
    resetNativesForTest()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    gm.getValue.mockReset()
    gm.registerMenu.mockReset()
    gm.addListener.mockReset()
  })

  it('bootstraps inside third-party http/https iframes while skipping script menus and cold-start DOM styles', () => {
    const fakeParent = {} as Window
    vi.spyOn(window, 'top', 'get').mockReturnValue(fakeParent)

    const runtime = bootstrapOffsiteMagnet()
    expect(runtime).toBeDefined()
    expect(runtime?.isMounted).toBe(true)
    expect(gm.getValue).toHaveBeenCalled()
    expect(gm.registerMenu).not.toHaveBeenCalled()
    expect(gm.addListener).toHaveBeenCalled()
    expect(document.body.children).toHaveLength(0)
    expect(document.head.querySelectorAll('style')).toHaveLength(0)
  })

  it('rejects non-http(s) and 115 documents from offsite magnet detection', () => {
    for (const route of [
      { protocol: 'https:', hostname: '115.com' },
      { protocol: 'https:', hostname: 'my.115.com' },
      { protocol: 'https:', hostname: 'dl.115cdn.net' },
      { protocol: 'about:', hostname: '' },
      { protocol: 'data:', hostname: '' },
      { protocol: 'blob:', hostname: '' },
      { protocol: 'file:', hostname: '' },
    ])
      expect(isOffsiteMagnetDocument(route), `${route.protocol}//${route.hostname}`).toBe(false)

    for (const route of [
      { protocol: 'https:', hostname: 'cdn.sofan.one' },
      { protocol: 'http:', hostname: 'example.com' },
      { protocol: 'https:', hostname: '115.com.evil.test' },
    ])
      expect(isOffsiteMagnetDocument(route), `${route.protocol}//${route.hostname}`).toBe(true)
  })

  it('blocks offsite magnet in third-party child frames nested under 115 ancestors without trusting top-level referrers', () => {
    const loc = { protocol: 'https:', hostname: 'cdn.example.com' }

    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: ['https://115.com'] })).toBe(false)
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: ['https://dl.115cdn.net'] })).toBe(false)
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, referrer: 'https://www.115.com/storage' })).toBe(false)
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: ['null'] })).toBe(true)
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: [], referrer: 'https://cu.sofan1.top/' })).toBe(true)

    // 子帧从 115 导航到普通域后：ancestorOrigins 可用时忽略旧 referrer，缺少时才回退 referrer
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: ['https://normal.example'], referrer: 'https://115.com/' })).toBe(true)
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: false, ancestorOrigins: [], referrer: 'https://115.com/' })).toBe(false)

    // 顶层页面从 115 跳转而来时的 document.referrer 不是祖先帧，不能误伤站外磁力检测
    expect(isOffsiteMagnetDocument(loc, { isTopFrame: true, ancestorOrigins: ['https://115.com'], referrer: 'https://115.com/' })).toBe(true)
  })

  it('matches all 14 115 app routes while keeping non-app 115 pages and subdomains isolated', () => {
    const appRoutes = [
      'https://115.com/',
      'https://115.com/?ct=file&ac=userfile',
      'https://115.com/?aid=1&cid=0',
      'https://115.com/?mode=wangpan',
      'https://115.com/?cid=0&mode=wangpan',
      'https://115.com/?mode=search&search_value=demo',
      'https://115.com/?cid=0&mode=search',
      'https://115.com/storage',
      'https://115.com/storage?tab=1',
      'https://115.com/storage#/drive',
      'https://115.com/storage/sub',
      'https://115.com/web/lixian/master/#/drive',
      'https://dl.115cdn.net/video/token',
      'https://dl.115cdn.net/web/lixian/master/magnet/open',
    ]

    for (const href of appRoutes) {
      const route = toRoute(href)
      expect(is115Site(route), `is115Site(${href})`).toBe(true)
      expect(is115AppRoute(route), `is115AppRoute(${href})`).toBe(true)
    }

    /** 非应用 115 页面及 115 子域：既不注入 115 bootstrap/CSS，也不启用站外磁力 */
    const nonApp115Pages = [
      'https://115.com/s/sw3abc123',
      'https://115.com/web/lixian/',
      'https://115.com/about',
      'https://my.115.com/settings',
      'https://webapi.115.com/files',
      'https://q.115.com/',
      'https://dl.115cdn.net/other',
    ]

    for (const href of nonApp115Pages) {
      const route = toRoute(href)
      expect(is115Site(route), `is115Site(${href})`).toBe(true)
      expect(is115AppRoute(route), `is115AppRoute(${href})`).toBe(false)
      expect(isOffsiteMagnetDocument(route), `isOffsiteMagnetDocument(${href})`).toBe(false)
    }

    // 第三方站点
    for (const href of ['https://example.com/', 'https://115.com.evil.test/', 'http://115.com/']) {
      const route = toRoute(href)
      expect(is115Site(route), `is115Site(${href})`).toBe(false)
      expect(is115AppRoute(route), `is115AppRoute(${href})`).toBe(false)
    }
  })
})
