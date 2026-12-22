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

describe('magnet panel fallback, selectionchange guard, and toast fault isolation', () => {
  let capturedShadow: ShadowRoot | undefined

  beforeEach(() => {
    gmMocks.setClipboard.mockReset()
    capturedShadow = undefined
    document.body.replaceChildren()
    nativesModule.resetNativesForTest()

    const origAttachShadow = Element.prototype.attachShadow
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
      const root = origAttachShadow.call(this, init)
      capturedShadow = root
      return root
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
    let mountedHost: HTMLElement | null = null
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => mountedHost,
    })
    nativesModule.resetNativesForTest()

    const anchor = document.createElement('a')
    anchor.href = magnetHref
    anchor.textContent = 'Demo'
    document.body.append(anchor)

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 50, clientY: 50, detail: 1 })
    const panel = displayMagnetPanel({ raw: magnetHref, inferred, node: anchor }, click)
    mountedHost = panel.host
    return { panel, shadow: capturedShadow! }
  }

  it('omits caption for normal magnet links and shows warning caption only for inferred hashes', () => {
    const normal = mountPanel(false)
    try {
      expect(normal.shadow.querySelector('p')).toBeNull()
      expect([...normal.shadow.querySelectorAll('button')].map(btn => btn.textContent)).toEqual([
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

  function clickShadowButton(shadow: ShadowRoot, label: string) {
    const button = [...shadow.querySelectorAll('button')].find(btn => btn.textContent === label)!
    expect(button).toBeDefined()
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0 })
    Object.defineProperty(down, 'pointerType', { value: 'mouse' })
    button.onpointerdown?.(down as unknown as PointerEvent)
    const up = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0, detail: 1 })
    button.onclick?.(up as unknown as PointerEvent)
    return button
  }

  it('falls back to selectable readonly textarea on clipboard failure and keeps panel open on selectionchange', async () => {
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
        expect(shadow.querySelector('textarea.copy-fallback')).not.toBeNull()
      })
      const ta = shadow.querySelector<HTMLTextAreaElement>('textarea.copy-fallback')!
      expect(ta.readOnly).toBe(true)
      expect(ta.value).toBe(magnetHref)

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
      clickShadowButton(shadow, '一键下载')
      await vi.waitFor(() => {
        expect(quickSpy).toHaveBeenCalledWith(magnetHref)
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
