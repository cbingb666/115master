// @vitest-environment jsdom

import type { ToastHandle } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as feedbackModule from '../feedback'
import * as nativesModule from '../natives'
import { displayMagnetPanel } from '../panel'
import { magnetService } from '../service'

const gmMocks = vi.hoisted(() => ({
  setClipboard: vi.fn(),
}))

vi.mock('$', () => ({
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
  GM_deleteValue: vi.fn(),
  GM_xmlhttpRequest: vi.fn(),
  GM_setClipboard: gmMocks.setClipboard,
  GM_registerMenuCommand: vi.fn(),
  GM_unregisterMenuCommand: vi.fn(),
  GM_addValueChangeListener: vi.fn(),
  GM_removeValueChangeListener: vi.fn(),
}))

const magnetHref = `magnet:?xt=urn:btih:${'ef'.repeat(20)}`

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

describe('magnet panel fallback, selectionchange guard, and toast fault isolation', () => {
  let capturedShadow: ShadowRoot | undefined
  let mountedHost: HTMLElement | null = null
  let rectOverride: ((element: Element) => DOMRect) | undefined

  function setRectOverride(override: ((element: Element) => DOMRect) | undefined) {
    rectOverride = override
  }

  beforeEach(() => {
    gmMocks.setClipboard.mockReset()
    capturedShadow = undefined
    mountedHost = null
    rectOverride = undefined
    document.body.replaceChildren()
    nativesModule.resetNativesForTest()

    const origAttachShadow = Element.prototype.attachShadow
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
      const root = origAttachShadow.call(this, init)
      mountedHost = this as HTMLElement
      capturedShadow = root
      return root
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return rectOverride ? rectOverride(this) : createMockRect(this)
    })
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number, y: number) => (x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight ? mountedHost : null),
    })
    vi.spyOn(nativesModule, 'isTrustedEvent').mockReturnValue(true)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })

  afterEach(() => {
    feedbackModule.unmountMagnetToast()
    vi.restoreAllMocks()
    nativesModule.resetNativesForTest()
    document.body.replaceChildren()
  })

  function mountPanel(inferred = false) {
    nativesModule.resetNativesForTest()

    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Demo'
    document.body.append(anchor)

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, detail: 1 })
    const panel = displayMagnetPanel({ raw: magnetHref, inferred, node: anchor }, click)
    if (!panel)
      throw new Error('expected usable panel')
    return { panel, shadow: capturedShadow! }
  }

  it('omits caption for normal magnet links and shows warning caption only for inferred hashes', () => {
    const normal = mountPanel(false)
    try {
      expect(normal.shadow.querySelector('p')).toBeNull()
      expect([...normal.shadow.querySelectorAll('.actions button')].map(btn => btn.textContent)).toEqual([
        '一键下载',
        '选择位置下载',
        '复制链接',
        '用默认应用打开',
      ])
    }
    finally {
      normal.panel.close()
    }

    const inferred = mountPanel(true)
    try {
      expect(inferred.shadow.querySelector('p')?.textContent).toBe('可能不是磁力链接，请核对')
    }
    finally {
      inferred.panel.close()
    }
  })

  it('returns undefined and removes host when clipped action area is not fully usable', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(300)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(150)
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Demo'
    document.body.append(anchor)
    nativesModule.resetNativesForTest()

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, detail: 1 })
    const panel = displayMagnetPanel({ raw: magnetHref, inferred: false, node: anchor }, click)
    expect(panel).toBeUndefined()
    expect(document.documentElement.children).toHaveLength(2)
  })

  it('rejects buttons clipped by the panel scrollport even when their centers are hit-testable', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(320)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(160)
    setRectOverride((element) => {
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
    })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Demo'
    document.body.append(anchor)
    nativesModule.resetNativesForTest()

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, detail: 1 })
    expect(displayMagnetPanel({ raw: magnetHref, inferred: false, node: anchor }, click)).toBeUndefined()
    expect(document.documentElement.children).toHaveLength(2)
  })

  it('degrades safely when elementFromPoint is unavailable instead of allowing dead buttons', () => {
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: undefined })
    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Demo'
    document.body.append(anchor)
    nativesModule.resetNativesForTest()

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, detail: 1 })
    expect(displayMagnetPanel({ raw: magnetHref, inferred: false, node: anchor }, click)).toBeUndefined()
    expect(document.documentElement.children).toHaveLength(2)
  })

  function clickShadowButton(shadow: ShadowRoot, label: string) {
    const button = [...shadow.querySelectorAll('button')].find(btn => btn.textContent === label)!
    expect(button).toBeDefined()
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0 })
    Object.defineProperty(down, 'pointerType', { value: 'mouse' })
    button.dispatchEvent(down)
    const up = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0, detail: 1 })
    button.dispatchEvent(up)
    return button
  }

  it('falls back to isolated readonly textarea on clipboard failure and keeps panel open on selectionchange', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    gmMocks.setClipboard.mockImplementation(() => {
      throw new Error('gm clipboard denied')
    })

    const { panel, shadow } = mountPanel()
    try {
      clickShadowButton(shadow, '复制链接')
      await vi.waitFor(() => {
        const field = shadow.querySelector('iframe[title="手动复制链接"]')
        expect(field?.getAttribute('sandbox')).toBe('allow-scripts')
        expect(field?.getAttribute('srcdoc')).toContain('readonly')
        expect(field?.getAttribute('srcdoc')).not.toContain(magnetHref)
      })

      shadow.querySelector<HTMLIFrameElement>('iframe')?.focus()
      // 模拟选区变更事件：浮层不应被误关闭
      vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection)
      document.dispatchEvent(new Event('selectionchange'))
      expect(panel.host.isConnected).toBe(true)
    }
    finally {
      panel.close()
    }
  })

  it('completes quickDownload even when toast() throws', async () => {
    vi.spyOn(feedbackModule, 'toast').mockImplementation(() => {
      throw new Error('toast broken')
    })
    const quickSpy = vi.spyOn(magnetService, 'quickDownload').mockResolvedValue('accepted')

    const { panel, shadow } = mountPanel()
    try {
      await vi.waitFor(() => expect(shadow.querySelector<HTMLButtonElement>('.actions button')?.disabled).toBe(false))
      clickShadowButton(shadow, '一键下载')
      await vi.waitFor(() => {
        expect(quickSpy).toHaveBeenCalledWith(magnetHref, undefined)
      })
    }
    finally {
      panel.close()
    }
  })

  it('dismissStaticMagnetToasts dismisses static receipts while leaving active loading handle untouched', () => {
    const staticDismiss = vi.fn()
    const loadingDismiss = vi.fn()
    const staticHandle = { id: 's1', dismiss: staticDismiss, update: vi.fn(), hide: vi.fn(), destroy: vi.fn() } as unknown as ToastHandle
    const loadingHandle = { id: 'l1', dismiss: loadingDismiss, update: vi.fn(), hide: vi.fn(), destroy: vi.fn() } as unknown as ToastHandle

    feedbackModule.trackStaticToast(staticHandle)
    feedbackModule.dismissStaticMagnetToasts()

    expect(staticDismiss).toHaveBeenCalledOnce()
    expect(loadingDismiss).not.toHaveBeenCalled()
    expect(loadingHandle.id).toBe('l1')
  })
})
