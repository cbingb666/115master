// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import * as nativesModule from '../natives'
import { resetNativesForTest } from '../natives'
import { is115AppRoute, is115Site } from '../origin'
import { displayMagnetPanel } from '../panel'
import { MagnetRuntime } from '../runtime'
import {
  matchesExcludedHost,
  normalizeHostRule,
  readMagnetSettings,
  writeMagnetSettings,
} from '../settings'

const gm = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  const listeners = new Map<number, (key: string, prev: unknown, next: unknown) => void>()
  const menus = new Map<number, { caption: string, cb: () => void }>()
  let nextListenerId = 1
  let nextMenuId = 1
  return {
    store,
    listeners,
    menus,
    reset() {
      store.clear()
      listeners.clear()
      menus.clear()
      nextListenerId = 1
      nextMenuId = 1
    },
    setValue(key: string, value: unknown) {
      const prev = store.get(key)
      store.set(key, value)
      for (const cb of [...listeners.values()])
        cb(key, prev, value)
    },
    getValue(key: string, fallback: unknown) {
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

function dispatchTrustedClick(target: HTMLElement) {
  vi.spyOn(nativesModule, 'isTrustedEvent').mockReturnValue(true)
  const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0 })
  Object.defineProperty(down, 'pointerType', { value: 'mouse' })
  target.dispatchEvent(down)

  const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 20, clientY: 20, button: 0, detail: 1 })
  target.dispatchEvent(click)
  return click
}

describe('exclusion rules, zero-side-effect routing, transactional interception, and circuit breaker', () => {
  beforeEach(() => {
    gm.reset()
    resetNativesForTest()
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
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['停用磁力检测（forum.example.com）'])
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

  it('applies outer page exclusion rules to child frames via ancestor origins or referrer hosts', () => {
    writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: ['cu.sofan1.top'] })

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
  })

  it('captures magnet anchors at document capture and stops later navigation handlers only after panel mounts', () => {
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Magnet Link'
    document.body.append(anchor)

    const pageBubble = vi.fn()
    const pageCaptureAfterRuntime = vi.fn()
    anchor.addEventListener('click', pageBubble)
    const closed = vi.fn()
    const panelHost = document.createElement('div')
    const displayPanel = vi.fn(() => ({ host: panelHost, close: closed }))
    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', displayPanel, isTopFrame: false })
    runtime.start()
    document.addEventListener('click', pageCaptureAfterRuntime, { capture: true })
    try {
      const click = dispatchTrustedClick(anchor)
      expect(displayPanel).toHaveBeenCalledOnce()
      expect(click.defaultPrevented).toBe(true)
      expect(pageCaptureAfterRuntime).not.toHaveBeenCalled()
      expect(pageBubble).not.toHaveBeenCalled()
    }
    finally {
      document.removeEventListener('click', pageCaptureAfterRuntime, { capture: true })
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

    const displayPanel = vi.fn(() => ({ host: document.createElement('div'), close: vi.fn() }))
    const runtime = new MagnetRuntime({ hostname: 'cdn.sofan.one', displayPanel, isTopFrame: false })
    runtime.start()
    try {
      vi.spyOn(nativesModule, 'isTrustedEvent').mockReturnValue(true)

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
      const disableMenu = [...gm.menus.values()][0]!
      disableMenu.cb()

      expect(runtime.isMounted).toBe(false)
      expect(readMagnetSettings().excludedHosts).toEqual(['forum.example.com'])
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['恢复磁力检测（forum.example.com）'])

      // 命中通配符排除规则时，恢复菜单展示实际规则而非仅域名
      writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: ['*.example.com'] })
      expect(runtime.isMounted).toBe(false)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['恢复磁力检测（*.example.com）'])

      // 模拟在另一标签页的偏好设置中移除该域名 -> 自动热挂载
      writeMagnetSettings({ ...readMagnetSettings(), excludedHosts: [] })
      expect(runtime.isMounted).toBe(true)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['停用磁力检测（forum.example.com）'])

      // 模拟全局关闭 -> 实时热卸载
      gm.setValue(GM_VALUE_KEY.MAGNET_SETTINGS, { ...readMagnetSettings(), enabled: false })
      expect(runtime.isMounted).toBe(false)
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['全局开启站外磁力检测'])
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
      expect([...gm.menus.values()].map(m => m.caption)).toEqual(['磁力检测已暂停，重试（broken.example.com）'])

      // 熔断后再点击不再调用 displayPanel
      dispatchTrustedClick(anchor)
      expect(displayPanel).toHaveBeenCalledTimes(3)
    }
    finally {
      runtime.destroy()
    }
  })

  it('deduplicates capture and bubble click events on #magnet-table so a single fault counts once', () => {
    vi.spyOn(nativesModule, 'isTrustedEvent').mockReturnValue(true)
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
