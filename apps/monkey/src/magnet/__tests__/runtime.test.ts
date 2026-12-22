// @vitest-environment jsdom

import type { FrameDocumentContext } from '../origin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import * as nativesModule from '../natives'
import { resetNativesForTest } from '../natives'
import { is115AppRoute, is115Site } from '../origin'
import { displayMagnetPanel } from '../panel'
import { MagnetRuntime } from '../runtime'
import {
  addExcludedHost,
  matchesExcludedHost,
  normalizeHostRule,
  readMagnetSettings,
  setQuickFolder,
  updateMagnetSettings,
  writeMagnetSettings,
} from '../settings'

const gm = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  const listeners = new Map<number, (key: string, prev: unknown, next: unknown) => void>()
  const menus = new Map<number, { caption: string, cb: () => void }>()
  let nextListenerId = 1
  let nextMenuId = 1
  let failRead = false
  return {
    store,
    listeners,
    menus,
    get failRead() {
      return failRead
    },
    set failRead(value: boolean) {
      failRead = value
    },
    reset() {
      store.clear()
      listeners.clear()
      menus.clear()
      nextListenerId = 1
      nextMenuId = 1
      failRead = false
    },
    setValue(key: string, value: unknown) {
      const prev = store.get(key)
      store.set(key, value)
      for (const cb of [...listeners.values()])
        cb(key, prev, value)
    },
    getValue(key: string, fallback: unknown) {
      if (failRead)
        throw new Error('GM_getValue unavailable')
      return store.has(key) ? store.get(key) : fallback
    },
    addListener(_key: string, cb: (key: string, prev: unknown, next: unknown) => void) {
      const id = nextListenerId++
      listeners.set(id, cb)
      return id
    },
    removeListener(id: number) {
      listeners.delete(id)
    },
    registerMenu(caption: string, cb: () => void) {
      const id = nextMenuId++
      menus.set(id, { caption, cb })
      return id
    },
    unregisterMenu(id: number) {
      menus.delete(id)
    },
  }
})

vi.mock('$', () => ({
  GM_getValue: gm.getValue,
  GM_setValue: gm.setValue,
  GM_deleteValue: (key: string) => gm.store.delete(key),
  GM_addValueChangeListener: gm.addListener,
  GM_removeValueChangeListener: gm.removeListener,
  GM_registerMenuCommand: gm.registerMenu,
  GM_unregisterMenuCommand: gm.unregisterMenu,
  GM_xmlhttpRequest: vi.fn(),
  GM_setClipboard: vi.fn(),
}))

const magnetHref = `magnet:?xt=urn:btih:${'cd'.repeat(20)}`

function menuCaptions(): string[] {
  return [...gm.menus.values()].map(menu => menu.caption)
}

function getMenu(caption: string) {
  const menu = [...gm.menus.values()].find(item => item.caption === caption)
  if (!menu)
    throw new Error(`未找到脚本菜单：${caption}`)
  return menu
}

function createRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

function createMockRect(element: Element): DOMRect {
  const width = window.innerWidth
  const height = window.innerHeight
  if (element.tagName === 'SECTION') {
    const contentHeight = width <= 410 ? 205 : 140
    return createRect(9, 8, Math.min(456, width - 18), Math.min(contentHeight, height - 16))
  }
  if (element.tagName === 'BUTTON') {
    const index = Array.from(element.parentElement?.children ?? []).indexOf(element)
    if (width <= 410) {
      const half = (width - 45) / 2
      const rects = [
        createRect(20, 80, width - 40, 40),
        createRect(20, 125, half, 40),
        createRect(20 + half + 5, 125, half, 40),
        createRect(20, 170, width - 40, 40),
      ]
      return rects[index] ?? createRect(0, 0, 0, 0)
    }
    return createRect(20 + index * 95, 80, 88, 40)
  }
  return createRect(0, 0, 0, 0)
}

function installPanelLayout(options: {
  width?: number
  height?: number
  hitTestable?: boolean
  hasElementFromPoint?: boolean
  rect?: (element: Element) => DOMRect
} = {}) {
  const width = options.width ?? 1024
  const height = options.height ?? 768
  const hitTestable = options.hitTestable ?? true
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height)

  const hosts: HTMLElement[] = []
  const shadows: ShadowRoot[] = []
  let currentHost: HTMLElement | null = null
  const origAttachShadow = Element.prototype.attachShadow
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
    const root = origAttachShadow.call(this, init)
    currentHost = this as HTMLElement
    hosts.push(currentHost)
    shadows.push(root)
    return root
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return options.rect ? options.rect(this) : createMockRect(this)
  })
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: options.hasElementFromPoint === false
      ? undefined
      : (x: number, y: number) => {
          if (!hitTestable || x < 0 || x > width || y < 0 || y > height)
            return null
          return currentHost
        },
  })
  resetNativesForTest()
  return { hosts, shadows }
}

function dispatchTrustedClick(target: HTMLElement, init: MouseEventInit = {}, detail = 1) {
  const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0, ...init })
  Object.defineProperty(down, 'pointerType', { value: 'mouse' })
  target.dispatchEvent(down)

  const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0, detail, ...init })
  target.dispatchEvent(click)
  return click
}

function dispatchKeyboardClick(target: HTMLElement, detail = 1) {
  const click = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: 0,
    clientX: 0,
    clientY: 0,
    detail,
  })
  Object.defineProperty(click, 'pointerType', { value: '' })
  Object.defineProperty(click, 'pointerId', { value: -1 })
  target.dispatchEvent(click)
  return click
}

describe('exclusion rules, zero-side-effect routing, transactional interception, and circuit breaker', () => {
  beforeEach(() => {
    gm.reset()
    resetNativesForTest()
    vi.spyOn(nativesModule, 'isTrustedEvent').mockReturnValue(true)
    document.head.replaceChildren()
    document.body.replaceChildren()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetNativesForTest()
    document.head.replaceChildren()
    document.body.replaceChildren()
  })

  it('routes only 115 app routes to bootstrap while blocking offsite magnet on all 115 subdomains', () => {
    expect(is115Site({ protocol: 'https:', hostname: '115.com' })).toBe(true)
    expect(is115Site({ protocol: 'https:', hostname: 'my.115.com' })).toBe(true)
    expect(is115Site({ protocol: 'https:', hostname: 'dl.115cdn.net' })).toBe(true)
    expect(is115AppRoute({ protocol: 'https:', hostname: '115.com', pathname: '/s/abc', search: '' })).toBe(false)
    expect(is115AppRoute({ protocol: 'https:', hostname: '115.com', pathname: '/storage', search: '' })).toBe(true)
    expect(is115Site({ protocol: 'http:', hostname: '115.com' })).toBe(false)
    expect(is115Site({ protocol: 'https:', hostname: '115.com.evil.test' })).toBe(false)
    expect(is115Site({ protocol: 'https:', hostname: 'example.com' })).toBe(false)
  })

  it('normalizes and matches exact, wildcard, and IPv6 exclusion rules accurately', () => {
    expect(normalizeHostRule('https://Sub.Example.COM:8443/path?a=1')).toBe('sub.example.com')
    expect(normalizeHostRule('*.Example.com')).toBe('*.example.com')
    expect(normalizeHostRule('[::1]')).toBe('[::1]')
    expect(normalizeHostRule('::1')).toBe('[::1]')
    expect(normalizeHostRule('[2001:DB8::1]:8080')).toBe('[2001:db8::1]')
    expect(normalizeHostRule('https://[2001:db8::1]:8443/path')).toBe('[2001:db8::1]')
    expect(normalizeHostRule('*.com')).toBeNull()
    expect(normalizeHostRule('foo.*.com')).toBeNull()
    expect(normalizeHostRule('not a host')).toBeNull()

    expect(matchesExcludedHost('example.com', ['example.com'])).toBe(true)
    expect(matchesExcludedHost('sub.example.com', ['example.com'])).toBe(false)
    expect(matchesExcludedHost('sub.example.com', ['*.example.com'])).toBe(true)
    expect(matchesExcludedHost('a.b.example.com', ['*.example.com'])).toBe(true)
    expect(matchesExcludedHost('example.com', ['*.example.com'])).toBe(true)
    expect(matchesExcludedHost('notexample.com', ['*.example.com'])).toBe(false)
    expect(matchesExcludedHost('::1', ['[::1]'])).toBe(true)
    expect(matchesExcludedHost('[2001:db8::1]', ['2001:DB8::1'])).toBe(true)
  })

  it('keeps zero DOM styles and zero localStorage access on third-party cold start', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem')
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(true)
      expect(document.head.querySelectorAll('style')).toHaveLength(0)
      expect(document.body.children).toHaveLength(0)
      expect(getItemSpy).not.toHaveBeenCalled()
      expect(setItemSpy).not.toHaveBeenCalled()
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])
    }
    finally {
      runtime.destroy()
    }
  })

  it('skips script menu registration inside child frames while staying mounted', () => {
    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(true)
      expect(gm.menus.size).toBe(0)
      expect(document.body.children).toHaveLength(0)
    }
    finally {
      runtime.destroy()
    }
  })

  it('applies outer page exclusion rules to child frames and ignores stale referrers when ancestorOrigins exist', () => {
    writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: ['cu.sofan1.top', 'old.example'] })

    const byAncestor = new MagnetRuntime({
      hostname: 'cdn.sofan.one',
      isTopFrame: false,
      frameContext: { isTopFrame: false, ancestorOrigins: ['https://cu.sofan1.top'] },
    })
    byAncestor.start()
    try {
      expect(byAncestor.isMounted).toBe(false)
      expect(gm.menus.size).toBe(0)
    }
    finally {
      byAncestor.destroy()
    }

    const byReferrer = new MagnetRuntime({
      hostname: 'cdn.sofan.one',
      isTopFrame: false,
      frameContext: { isTopFrame: false, referrer: 'https://cu.sofan1.top/hash/demo' },
    })
    byReferrer.start()
    try {
      expect(byReferrer.isMounted).toBe(false)
    }
    finally {
      byReferrer.destroy()
    }

    /** 子帧从旧域导航到正常域后，ancestorOrigins 可用时不再沿用旧 document.referrer 误停 */
    const afterNavigation = new MagnetRuntime({
      hostname: 'normal.example',
      isTopFrame: false,
      frameContext: { isTopFrame: false, ancestorOrigins: ['https://normal.example'], referrer: 'https://old.example/' },
    })
    afterNavigation.start()
    try {
      expect(afterNavigation.isMounted).toBe(true)
    }
    finally {
      afterNavigation.destroy()
    }
  })

  it('refreshes frame context on re-initialization and settings synchronization', () => {
    writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: ['excluded.example'] })
    let context: FrameDocumentContext = { isTopFrame: false, ancestorOrigins: ['https://excluded.example'] }
    const runtime = new MagnetRuntime({
      hostname: 'cdn.sofan.one',
      isTopFrame: false,
      frameContext: () => context,
    })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(false)
      context = { isTopFrame: false, ancestorOrigins: ['https://allowed.example'] }
      writeMagnetSettings({ ...readMagnetSettings() })
      expect(runtime.isMounted).toBe(true)
    }
    finally {
      runtime.destroy()
    }
  })

  it('captures magnet anchors in child frames with a real mounted panel before stopping later handlers', () => {
    const { hosts } = installPanelLayout({ width: 800, height: 480 })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)

    const pageBubble = vi.fn()
    const pageCaptureAfterRuntime = vi.fn()
    anchor.addEventListener('click', pageBubble)
    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    document.addEventListener('click', pageCaptureAfterRuntime, { capture: true })
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(true)
      expect(pageCaptureAfterRuntime).not.toHaveBeenCalled()
      expect(pageBubble).not.toHaveBeenCalled()
      expect(hosts).toHaveLength(1)
      expect(hosts[0]!.isConnected).toBe(true)
      expect(document.documentElement.contains(hosts[0]!)).toBe(true)
    }
    finally {
      document.removeEventListener('click', pageCaptureAfterRuntime, { capture: true })
      runtime.destroy()
    }
  })

  it('does not swallow clicks in a default 300x150 iframe when the panel cannot fit a usable action area', () => {
    const { hosts } = installPanelLayout({ width: 300, height: 150 })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const pageHandler = vi.fn()
    anchor.addEventListener('click', pageHandler)

    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(pageHandler).toHaveBeenCalledOnce()
      expect(hosts.every(host => !host.isConnected)).toBe(true)
      expect(document.documentElement.children).toHaveLength(2)
    }
    finally {
      runtime.destroy()
    }
  })

  it('keeps top-level page custom click handlers working before or without 115Master interception', () => {
    const { hosts, shadows } = installPanelLayout({ width: 1024, height: 768 })
    const customPrevented = document.createElement('a')
    customPrevented.href = magnetHref
    customPrevented.textContent = 'Custom Prevent'
    document.body.append(customPrevented)

    const runtime = new MagnetRuntime({ hostname: 'forum.example.com', isTopFrame: true })
    runtime.start()
    try {
      const customHandler = vi.fn((event: Event) => {
        event.preventDefault()
      })
      customPrevented.addEventListener('click', customHandler)
      const first = dispatchTrustedClick(customPrevented)
      expect(customHandler).toHaveBeenCalledOnce()
      expect(first.defaultPrevented).toBe(true)
      expect(hosts).toHaveLength(0)

      const customThenPanel = document.createElement('a')
      customThenPanel.href = magnetHref
      customThenPanel.textContent = 'Custom Then Panel'
      document.body.append(customThenPanel)
      const observed = vi.fn()
      customThenPanel.addEventListener('click', observed)
      const second = dispatchTrustedClick(customThenPanel)
      expect(observed).toHaveBeenCalledOnce()
      expect(second.defaultPrevented).toBe(true)
      expect(hosts).toHaveLength(1)
      expect(hosts[0]!.isConnected).toBe(true)
      expect(shadows[0]!.querySelectorAll('button')).toHaveLength(4)
    }
    finally {
      runtime.destroy()
    }
  })

  it('keeps a usable panel after a double click instead of swallowing the second click without UI', () => {
    const { hosts } = installPanelLayout({ width: 1024, height: 768 })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)

    const runtime = new MagnetRuntime({ hostname: 'forum.example.com', isTopFrame: true })
    runtime.start()
    try {
      const first = dispatchTrustedClick(anchor, {}, 1)
      expect(first.defaultPrevented).toBe(true)
      expect(hosts).toHaveLength(1)
      expect(hosts[0]!.isConnected).toBe(true)

      const second = dispatchTrustedClick(anchor, {}, 2)
      expect(second.defaultPrevented).toBe(true)
      expect(hosts).toHaveLength(2)
      expect(hosts[0]!.isConnected).toBe(false)
      expect(hosts[1]!.isConnected).toBe(true)
    }
    finally {
      runtime.destroy()
    }
  })

  it('does not intercept normal links or modifier and non-primary clicks', () => {
    const normal = document.createElement('a')
    normal.href = 'https://example.com/file'
    normal.textContent = 'Normal Link'
    document.body.append(normal)

    const magnet = document.createElement('a')
    magnet.href = magnetHref
    magnet.textContent = 'Magnet Link'
    document.body.append(magnet)

    const displayPanel = vi.fn(() => undefined)
    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', displayPanel, isTopFrame: false })
    runtime.start()
    try {
      let normalPreventedAtPage = false
      normal.addEventListener('click', (event) => {
        normalPreventedAtPage = event.defaultPrevented
        event.preventDefault()
      })
      dispatchTrustedClick(normal)
      expect(displayPanel).not.toHaveBeenCalled()
      expect(normalPreventedAtPage).toBe(false)

      for (const init of [
        { ctrlKey: true },
        { shiftKey: true },
        { altKey: true },
        { metaKey: true },
        { button: 1 },
        { button: 2 },
      ]) {
        let magnetPreventedAtPage = false
        const listener = (event: MouseEvent) => {
          magnetPreventedAtPage = event.defaultPrevented
          event.preventDefault()
        }
        magnet.addEventListener('click', listener)
        const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0, ...init })
        Object.defineProperty(down, 'pointerType', { value: 'mouse' })
        magnet.dispatchEvent(down)
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, detail: 1, ...init })
        magnet.dispatchEvent(click)
        magnet.removeEventListener('click', listener)
        expect(magnetPreventedAtPage).toBe(false)
      }
      expect(displayPanel).not.toHaveBeenCalled()
    }
    finally {
      runtime.destroy()
    }
  })

  it('hot-unmounts immediately via extension menu and hot-remounts when removed from preferences', () => {
    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(true)
      const disableMenu = getMenu('停用磁力检测（forum.example.com）')
      disableMenu.cb()

      expect(runtime.isMounted).toBe(false)
      expect(readMagnetSettings().excludedHosts).toEqual(['forum.example.com'])
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '恢复磁力检测（forum.example.com）'])

      // 命中通配符排除规则时，恢复菜单展示实际规则而非仅域名
      writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: ['*.example.com'] })
      expect(runtime.isMounted).toBe(false)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '恢复磁力检测（*.example.com）'])

      // 模拟在另一标签页的偏好设置中移除该域名 -> 自动热挂载
      writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: [] })
      expect(runtime.isMounted).toBe(true)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])

      // 模拟全局关闭 -> 实时卸载
      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, { ...readMagnetSettings(), enabled: false })
      expect(runtime.isMounted).toBe(false)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局开启站外磁力检测'])
    }
    finally {
      runtime.destroy()
    }
  })

  it('toggles global detection from the script menu in both directions and preserves exclusions and quick folders', () => {
    const original = {
      enabled: true,
      detectBareHash: false,
      excludedHosts: ['keep.example'],
      quickFolderByUid: { 1001: '888' },
    }
    const { hosts } = installPanelLayout({ width: 1024, height: 768 })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    writeMagnetSettings(original)

    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(menuCaptions()).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])

      getMenu('全局停用站外磁力检测').cb()
      expect(readMagnetSettings()).toEqual({ ...original, enabled: false })
      expect(runtime.isMounted).toBe(false)
      expect(menuCaptions()).toEqual(['全局开启站外磁力检测'])
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(hosts).toHaveLength(0)

      getMenu('全局开启站外磁力检测').cb()
      expect(readMagnetSettings()).toEqual(original)
      expect(runtime.isMounted).toBe(true)
      expect(menuCaptions()).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])
    }
    finally {
      runtime.destroy()
    }
  })

  it('unregisters every registered script menu command without leaking stale entries', () => {
    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(gm.menus.size).toBe(2)
      runtime.start()
      expect(gm.menus.size).toBe(2)

      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, { ...readMagnetSettings(), enabled: false })
      expect(gm.menus.size).toBe(1)
      expect(menuCaptions()).toEqual(['全局开启站外磁力检测'])

      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, { ...readMagnetSettings(), enabled: true })
      expect(gm.menus.size).toBe(2)
      expect(menuCaptions()).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])
    }
    finally {
      runtime.destroy()
    }
    expect(gm.menus.size).toBe(0)
  })

  it('fails closed and lets native clicks pass when GM settings read throws', () => {
    gm.failRead = true
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const pageHandler = vi.fn()
    anchor.addEventListener('click', pageHandler)

    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    try {
      expect(readMagnetSettings().enabled).toBe(false)
      expect(runtime.isMounted).toBe(false)
      expect(gm.menus.size).toBe(0)

      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(pageHandler).toHaveBeenCalledOnce()
    }
    finally {
      runtime.destroy()
      gm.failRead = false
    }
  })

  it('fails closed on settings writes and unregisters stale menus when GM reads fail', () => {
    const original = {
      enabled: true,
      detectBareHash: false,
      excludedHosts: ['keep.example'],
      quickFolderByUid: { 1001: '888' },
    }
    writeMagnetSettings(original)
    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(true)
      const disableMenu = getMenu('停用磁力检测（forum.example.com）')
      expect(disableMenu.caption).toBe('停用磁力检测（forum.example.com）')

      gm.failRead = true
      disableMenu.cb()
      expect(gm.store.get(GM_VALUE_KEY.MAGNET_SETTINGS)).toEqual(original)
      expect(runtime.isMounted).toBe(false)
      expect(gm.menus.size).toBe(0)

      runtime.start()
      expect(gm.menus.size).toBe(0)

      expect(updateMagnetSettings(cur => ({ ...cur, enabled: false }))).toMatchObject({ enabled: false })
      writeMagnetSettings({ ...original, enabled: false })
      expect(addExcludedHost('other.example')).toMatchObject({ ok: false, unavailable: true })
      expect(setQuickFolder('2002', '999')).toMatchObject({ enabled: false })
      expect(gm.store.get(GM_VALUE_KEY.MAGNET_SETTINGS)).toEqual(original)
    }
    finally {
      runtime.destroy()
      gm.failRead = false
    }
  })

  it('stays disabled on null or undefined settings notifications and reactivates on a valid update', () => {
    const runtime = new MagnetRuntime({ hostname: 'forum.example.com' })
    runtime.start()
    try {
      expect(runtime.isMounted).toBe(true)
      gm.failRead = true
      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, null)
      expect(runtime.isMounted).toBe(false)
      expect(gm.menus.size).toBe(0)

      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, undefined)
      expect(runtime.isMounted).toBe(false)
      expect(gm.menus.size).toBe(0)
      expect(readMagnetSettings().enabled).toBe(false)

      gm.failRead = false
      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, {
        enabled: true,
        detectBareHash: false,
        excludedHosts: [],
        quickFolderByUid: {},
      })
      expect(runtime.isMounted).toBe(true)
      expect(readMagnetSettings().detectBareHash).toBe(false)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '停用磁力检测（forum.example.com）'])
    }
    finally {
      runtime.destroy()
      gm.failRead = false
    }
  })

  it('falls back when a panel button is clipped by the scrollport even if its center is hit-testable', () => {
    const { hosts } = installPanelLayout({
      width: 320,
      height: 160,
      rect: (element) => {
        if (element.tagName === 'SECTION')
          return createRect(9, 8, 302, 144)
        if (element.tagName === 'BUTTON') {
          const index = Array.from(element.parentElement?.children ?? []).indexOf(element)
          const rects = [
            createRect(20, 20, 260, 30),
            createRect(20, 55, 125, 30),
            createRect(155, 55, 125, 30),
            createRect(20, 118.8, 260, 40),
          ]
          return rects[index] ?? createRect(0, 0, 0, 0)
        }
        return createRect(0, 0, 0, 0)
      },
    })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const pageHandler = vi.fn()
    anchor.addEventListener('click', pageHandler)

    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(pageHandler).toHaveBeenCalledOnce()
      expect(hosts.every(host => !host.isConnected)).toBe(true)
    }
    finally {
      runtime.destroy()
    }
  })

  it('falls back consistently when elementFromPoint is unavailable', () => {
    const { hosts } = installPanelLayout({ width: 800, height: 480, hasElementFromPoint: false })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const pageHandler = vi.fn()
    anchor.addEventListener('click', pageHandler)

    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', isTopFrame: false })
    runtime.start()
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(pageHandler).toHaveBeenCalledOnce()
      expect(hosts.every(host => !host.isConnected)).toBe(true)
    }
    finally {
      runtime.destroy()
    }
  })

  it('intercepts Firefox-style keyboard activation clicks without breaking normal keyboard links', () => {
    const { hosts, shadows } = installPanelLayout({ width: 1024, height: 768 })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const normal = document.createElement('a')
    normal.href = 'https://example.com/'
    normal.textContent = 'Normal'
    document.body.append(normal)

    const runtime = new MagnetRuntime({ hostname: 'forum.example.com', isTopFrame: true })
    runtime.start()
    try {
      let normalPreventedAtPage = false
      normal.addEventListener('click', (event) => {
        normalPreventedAtPage = event.defaultPrevented
        event.preventDefault()
      })
      dispatchKeyboardClick(normal, 1)
      expect(normalPreventedAtPage).toBe(false)
      expect(hosts).toHaveLength(0)

      const click = dispatchKeyboardClick(anchor, 1)
      expect(click.defaultPrevented).toBe(true)
      expect(hosts).toHaveLength(1)
      expect(hosts[0]!.isConnected).toBe(true)
      expect(shadows[0]!.activeElement?.textContent).toBe('一键下载')
    }
    finally {
      runtime.destroy()
    }
  })

  it('transactional click: does not preventDefault when attachShadow throws', () => {
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)
    const pageBubble = vi.fn()
    anchor.addEventListener('click', pageBubble)

    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(() => {
      throw new Error('attachShadow sabotaged')
    })
    resetNativesForTest()

    const runtime = new MagnetRuntime({ hostname: 'hostile.example.com' })
    runtime.start()
    const laterDocumentCapture = vi.fn()
    document.addEventListener('click', laterDocumentCapture, { capture: true })
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(pageBubble).toHaveBeenCalledOnce()
      expect(laterDocumentCapture).toHaveBeenCalledOnce()
      // 没有残留浮层 host 挂在 documentElement 上
      expect(document.documentElement.children).toHaveLength(2) // head + body
    }
    finally {
      document.removeEventListener('click', laterDocumentCapture, { capture: true })
      runtime.destroy()
    }
  })

  it('transactional click: does not preventDefault when showPopover throws', () => {
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)

    const origShowPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover')
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: () => {
        throw new Error('showPopover blocked')
      },
    })

    const runtime = new MagnetRuntime({
      hostname: 'popover-error.example.com',
      displayPanel: (hit, ev, hooks) => displayMagnetPanel(hit, ev, hooks),
    })
    runtime.start()
    try {
      const click = dispatchTrustedClick(anchor)
      expect(click.defaultPrevented).toBe(false)
      expect(document.documentElement.children).toHaveLength(2)
    }
    finally {
      runtime.destroy()
      if (origShowPopover)
        Object.defineProperty(HTMLElement.prototype, 'showPopover', origShowPopover)
      else
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).showPopover
    }
  })

  it('circuit breaker trips and tears down listeners after 3 consecutive faults', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)

    const onTrip = vi.fn()
    const displayPanel = vi.fn(() => {
      throw new Error('render boom')
    })
    const runtime = new MagnetRuntime({
      hostname: 'broken.example.com',
      displayPanel,
      onTrip,
    })
    runtime.start()
    try {
      for (let i = 0; i < 3; i++) {
        const click = dispatchTrustedClick(anchor)
        expect(click.defaultPrevented).toBe(false)
      }
      expect(runtime.isTripped).toBe(true)
      expect(runtime.isMounted).toBe(false)
      expect(onTrip).toHaveBeenCalledOnce()
      expect(warnSpy).toHaveBeenCalledOnce()
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局停用站外磁力检测', '磁力检测已暂停，重试（broken.example.com）'])

      // 熔断后再点击不再调用 displayPanel
      dispatchTrustedClick(anchor)
      expect(displayPanel).toHaveBeenCalledTimes(3)
    }
    finally {
      runtime.destroy()
    }
  })

  it('deduplicates capture and bubble click events on #magnet-table so a single fault counts once', () => {
    const table = document.createElement('table')
    table.id = 'magnet-table'
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Table Magnet'
    table.append(anchor)
    document.body.append(table)

    const displayPanel = vi.fn(() => {
      throw new Error('render boom')
    })
    const runtime = new MagnetRuntime({
      hostname: 'table.example.com',
      displayPanel,
    })
    runtime.start()
    try {
      /** 模拟键盘 Enter（detail=0），事件先经 document capture 再冒泡到 window */
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 0 })
      anchor.dispatchEvent(click)
      expect(displayPanel).toHaveBeenCalledTimes(1)
      expect(runtime.isTripped).toBe(false)
    }
    finally {
      runtime.destroy()
    }
  })
})
