// @vitest-environment jsdom

import type { ToastService } from '../types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { setMotionPreference } from '../../../motion'
import { ModalHost } from '../../Modal/ModalHost'
import { createModalService } from '../../Modal/service'
import { mountHostToast } from '../host'
import { createToastService, useToast } from '../service'
import { ToastHost } from '../ToastHost'

const cleanups: Array<() => void> = []

function mountHost(service?: ToastService, props: Record<string, unknown> = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const svc = service ?? createToastService()
  let captured: ToastService | undefined
  const app = createApp({
    setup() {
      return () => h(ToastHost, { service: svc, ...props }, {
        default: () => h({
          setup() {
            captured = useToast()
            return () => null
          },
        }),
      })
    },
  })
  app.mount(container)
  const unmount = () => {
    app.unmount()
    container.remove()
  }
  cleanups.push(unmount)
  return { container, service: svc, captured: captured!, unmount }
}

beforeEach(() => {
  vi.useFakeTimers()
  setMotionPreference('standard')
})

afterEach(() => {
  cleanups.splice(0).forEach(fn => fn())
  setMotionPreference('system')
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('toast service & ToastHost', () => {
  it('applies semantic default durations and waits for exit transition before removing', async () => {
    const { container, service } = mountHost()
    const onClose = vi.fn()

    service.success('已保存', { onClose })
    service.info('已定位')
    service.warning('磁盘偏满')
    service.error('请求失败')
    service.loading('处理中…')
    await nextTick()

    expect(container.querySelectorAll('[data-ui-toast]')).toHaveLength(5)
    expect(service.entries.value.map(item => [item.type, item.duration])).toEqual([
      ['loading', 0],
      ['error', 6000],
      ['warning', 4500],
      ['info', 3000],
      ['success', 3000],
    ])

    // 3000ms 时 success 和 info 进入退场动画，尚未销毁
    vi.advanceTimersByTime(3000)
    await nextTick()
    expect(service.entries.value.find(item => item.type === 'success')?.phase).toBe('leaving')
    expect(onClose).not.toHaveBeenCalled()

    // 再过 160ms 退场结束，真正移除并触发 onClose
    vi.advanceTimersByTime(160)
    await nextTick()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(service.entries.value.map(item => item.type)).toEqual(['loading', 'error', 'warning'])

    // 4500ms + 160ms 移除 warning
    vi.advanceTimersByTime(1500)
    await nextTick()
    expect(service.entries.value.map(item => item.type)).toEqual(['loading', 'error'])

    // 6000ms + 160ms 移除 error，loading 保持常驻
    vi.advanceTimersByTime(1500)
    await nextTick()
    expect(service.entries.value.map(item => item.type)).toEqual(['loading'])
  })

  it('elevates duration to at least 6000ms when action is provided and prevents concurrent re-entry', async () => {
    const { container, service } = mountHost()
    let resolveAction!: () => void
    const onClick = vi.fn(() => new Promise<void>((resolve) => {
      resolveAction = resolve
    }))

    service.success('已移入回收站', {
      action: { label: '撤销', onClick },
    })
    await nextTick()

    expect(service.entries.value[0]!.duration).toBe(6000)
    const actionBtn = container.querySelector<HTMLButtonElement>('[data-ui-toast-action]')!
    expect(actionBtn).toBeTruthy()

    // 连续点击仅触发一次
    actionBtn.click()
    await nextTick()
    actionBtn.click()
    await nextTick()
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(actionBtn.disabled).toBe(true)

    // 异步执行期间不因超时关闭
    vi.advanceTimersByTime(10000)
    await nextTick()
    expect(service.entries.value).toHaveLength(1)

    resolveAction()
    await Promise.resolve()
    await nextTick()
    vi.advanceTimersByTime(160)
    await nextTick()
    expect(service.entries.value).toHaveLength(0)
  })

  it('supports in-place loading -> success/error morph via update() and promise()', async () => {
    const { service } = mountHost()

    const handle = service.loading('导入字幕中…')
    expect(service.entries.value[0]!.duration).toBe(0)

    handle.update({ type: 'success', content: '导入成功' })
    expect(service.entries.value).toHaveLength(1)
    expect(service.entries.value[0]!.id).toBe(handle.id)
    expect(service.entries.value[0]!.type).toBe('success')
    expect(service.entries.value[0]!.duration).toBe(3000)
    expect(service.entries.value[0]!.morphedAt).toBeGreaterThan(0)

    service.clear()

    /** promise() resolve */
    const value = await service.promise(
      Promise.resolve(42),
      {
        loading: '正在同步…',
        success: n => `已同步 ${n} 项`,
        error: '同步失败',
      },
    )
    expect(value).toBe(42)
    expect(service.entries.value).toHaveLength(1)
    expect(service.entries.value[0]!.type).toBe('success')
    expect(service.entries.value[0]!.content).toBe('已同步 42 项')

    /** promise() reject preserves error */
    const boom = new Error('网络中断')
    await expect(service.promise(
      Promise.reject(boom),
      {
        loading: '提交中…',
        success: '已提交',
        error: err => `失败：${err instanceof Error ? err.message : String(err)}`,
      },
    )).rejects.toBe(boom)
    expect(service.entries.value[0]!.type).toBe('error')
    expect(service.entries.value[0]!.content).toBe('失败：网络中断')
  })

  it('coalesces duplicate toasts within 3000ms window and resets timer', async () => {
    const { container, service } = mountHost()

    const first = service.success('已复制链接')
    vi.advanceTimersByTime(2000)
    const second = service.success('已复制链接')
    await nextTick()

    expect(second.id).toBe(first.id)
    expect(service.entries.value).toHaveLength(1)
    expect(service.entries.value[0]!.count).toBe(2)
    expect(container.querySelector('[data-ui-toast-badge]')?.textContent?.trim()).toBe('×2')

    // 重置计时器后 2000ms 仍应存活（距第二次仅过 2000ms）
    vi.advanceTimersByTime(2000)
    await nextTick()
    expect(service.entries.value).toHaveLength(1)

    // 再过 1000 + 160ms 后关闭
    vi.advanceTimersByTime(1160)
    await nextTick()
    expect(service.entries.value).toHaveLength(0)

    // 支持显式 dedupeKey
    service.info('A', { dedupeKey: 'same-op' })
    service.info('B', { dedupeKey: 'same-op' })
    expect(service.entries.value).toHaveLength(1)
    expect(service.entries.value[0]!.count).toBe(2)
  })

  it('pauses timers on hover/focus/visibility hidden and pads remaining to 1200ms on resume', async () => {
    const { container, service } = mountHost()
    service.success('已完成')
    await nextTick()

    const hostEl = container.querySelector<HTMLElement>('[data-ui-toast-host]')!
    // 1. hover: 运行 2500ms，剩余 500ms
    vi.advanceTimersByTime(2500)
    hostEl.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
    await nextTick()
    expect(service.paused.value).toBe(true)

    // 悬停 10 秒不会关闭
    vi.advanceTimersByTime(10000)
    await nextTick()
    expect(service.entries.value).toHaveLength(1)

    // 移出后不足 1200ms 补足至 1200ms
    hostEl.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
    await nextTick()
    expect(service.paused.value).toBe(false)
    expect(service.entries.value[0]!.remaining).toBe(1200)

    vi.advanceTimersByTime(1100)
    await nextTick()
    expect(service.entries.value[0]!.phase).not.toBe('leaving')

    vi.advanceTimersByTime(260)
    await nextTick()
    expect(service.entries.value).toHaveLength(0)

    // 2. focus: focusin 暂停倒计时，focusout 移出容器后补足至 1200ms
    service.success('聚焦通知')
    await nextTick()
    const closeBtn = container.querySelector<HTMLButtonElement>('[data-ui-toast-close]')!
    expect(closeBtn).toBeTruthy()

    vi.advanceTimersByTime(2500)
    closeBtn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()
    expect(service.paused.value).toBe(true)

    vi.advanceTimersByTime(10000)
    await nextTick()
    expect(service.entries.value).toHaveLength(1)

    closeBtn.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }))
    await nextTick()
    expect(service.paused.value).toBe(false)
    expect(service.entries.value[0]!.remaining).toBe(1200)

    vi.advanceTimersByTime(1100)
    await nextTick()
    expect(service.entries.value[0]!.phase).not.toBe('leaving')

    vi.advanceTimersByTime(260)
    await nextTick()
    expect(service.entries.value).toHaveLength(0)

    /** 3. visibilitychange: 页面隐藏暂停倒计时，恢复可见后补足至 1200ms */
    const origVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    let visibilityState: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilityState,
    })

    try {
      service.success('后台通知')
      await nextTick()

      vi.advanceTimersByTime(2500)
      visibilityState = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(service.paused.value).toBe(true)

      vi.advanceTimersByTime(10000)
      await nextTick()
      expect(service.entries.value).toHaveLength(1)

      visibilityState = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(service.paused.value).toBe(false)
      expect(service.entries.value[0]!.remaining).toBe(1200)

      vi.advanceTimersByTime(1100)
      await nextTick()
      expect(service.entries.value[0]!.phase).not.toBe('leaving')

      vi.advanceTimersByTime(260)
      await nextTick()
      expect(service.entries.value).toHaveLength(0)
    }
    finally {
      if (origVisibilityDescriptor)
        Object.defineProperty(document, 'visibilityState', origVisibilityDescriptor)
      else
        delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState
    }
  })

  it('enforces maxQueue cap, collapses stack into 3 visible depth layers, and expands on click', async () => {
    const { container, service } = mountHost()
    for (let i = 1; i <= 6; i++)
      service.info(`消息 ${i}`)
    await nextTick()

    expect(service.entries.value).toHaveLength(5)
    expect(container.querySelector('[data-ui-toast-stack]')?.getAttribute('data-ui-toast-stack')).toBe('collapsed')

    const expandBtn = container.querySelector<HTMLButtonElement>('[data-ui-toast-expand]')!
    expect(expandBtn.textContent).toContain('还有 4 条通知')
    expandBtn.click()
    await nextTick()
    expect(container.querySelector('[data-ui-toast-stack]')?.getAttribute('data-ui-toast-stack')).toBe('expanded')
  })

  it('degrades to fixed + ui-z-toast when Popover API is unavailable and uses Top Layer when available', async () => {
    /** 1. 默认 jsdom 无 showPopover -> 降级 ui-z-toast */
    const fallback = mountHost()
    fallback.service.info('降级模式')
    await nextTick()
    const fallbackHost = fallback.container.querySelector<HTMLElement>('[data-ui-toast-host]')!
    expect(fallbackHost.getAttribute('data-ui-toast-top-layer')).toBe('false')
    expect(fallbackHost.classList.contains('ui-z-toast')).toBe(true)
    fallback.unmount()

    /** 2. 模拟支持 Popover API -> showPopover() 并在新 dialog 打开后重提置顶且不丢焦点 */
    const openPopovers = new Set<HTMLElement>()
    const showPopover = vi.fn(function (this: HTMLElement) {
      openPopovers.add(this)
    })
    const hidePopover = vi.fn(function (this: HTMLElement) {
      openPopovers.delete(this)
    })
    const origMatches = HTMLElement.prototype.matches
    const origShow = (HTMLElement.prototype as { showPopover?: () => void }).showPopover
    const origHide = (HTMLElement.prototype as { hidePopover?: () => void }).hidePopover
    Object.defineProperty(HTMLElement.prototype, 'showPopover', { value: showPopover, configurable: true })
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value: hidePopover, configurable: true })
    HTMLElement.prototype.matches = function (selector: string) {
      if (selector === ':popover-open')
        return openPopovers.has(this)
      return origMatches.call(this, selector)
    }

    try {
      const { container, service } = mountHost()
      service.info('置顶通知')
      await nextTick()
      await nextTick()

      const hostEl = container.querySelector<HTMLElement>('[data-ui-toast-host]')!
      expect(showPopover).toHaveBeenCalledTimes(1)
      expect(hostEl.getAttribute('data-ui-toast-top-layer')).toBe('true')

      /** 打开原生 dialog 并把焦点放进 dialog 内，触发 focusin 后 ToastHost 重提置顶且不抢焦点 */
      const dialog = document.createElement('dialog')
      dialog.setAttribute('open', '')
      const dialogInput = document.createElement('input')
      dialog.append(dialogInput)
      document.body.append(dialog)
      dialogInput.focus()
      dialogInput.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }))

      vi.advanceTimersByTime(32)
      await nextTick()
      expect(hidePopover).toHaveBeenCalledTimes(1)
      expect(showPopover).toHaveBeenCalledTimes(2)
      expect(document.activeElement).toBe(dialogInput)
    }
    finally {
      HTMLElement.prototype.matches = origMatches
      if (origShow === undefined)
        delete (HTMLElement.prototype as { showPopover?: () => void }).showPopover
      else
        Object.defineProperty(HTMLElement.prototype, 'showPopover', { value: origShow, configurable: true })
      if (origHide === undefined)
        delete (HTMLElement.prototype as { hidePopover?: () => void }).hidePopover
      else
        Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value: origHide, configurable: true })
    }
  })

  it('mirrors latest 1 toast into Document PiP overlayHost and compacts under 360px', async () => {
    const { service } = mountHost()
    const pipContainer = document.createElement('div')
    document.body.append(pipContainer)
    vi.spyOn(pipContainer, 'getBoundingClientRect').mockReturnValue({
      width: 300,
      height: 170,
      top: 0,
      left: 0,
      right: 300,
      bottom: 170,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })

    const unregister = service.registerPipMirror({ container: pipContainer })
    service.info('旧消息')
    service.success('已开启字幕', { description: '次要说明在窄窗中隐藏' })
    await nextTick()

    const pipVp = pipContainer.querySelector<HTMLElement>('[data-ui-toast-pip]')!
    expect(pipVp).toBeTruthy()
    expect(pipVp.getAttribute('data-ui-toast-pip-compact')).toBe('true')
    expect(pipVp.querySelectorAll('[data-ui-toast]')).toHaveLength(1)
    expect(pipVp.textContent).toContain('已开启字幕')
    expect(pipVp.textContent).not.toContain('次要说明在窄窗中隐藏')
    expect(pipVp.querySelector('[data-ui-toast-close]')).toBeNull()

    unregister()
    await nextTick()
    expect(pipContainer.querySelector('[data-ui-toast-pip]')).toBeNull()
  })

  it('provides accessible live regions, native close button, and blocks player activation keys when configured', async () => {
    const { container, service } = mountHost()
    const unregister = service.registerContext(() => ({
      surface: 'overlay',
      stopActivationKeys: true,
    }))

    service.error('接口超时', { action: { label: '重试', onClick: vi.fn() } })
    await nextTick()

    const hostEl = container.querySelector<HTMLElement>('[data-ui-toast-host]')!
    expect(hostEl.getAttribute('data-ui-toast-surface')).toBe('overlay')
    expect(container.querySelector('[data-ui-toast-live-assertive]')?.textContent).toContain('接口超时')

    const closeBtn = container.querySelector<HTMLButtonElement>('[data-ui-toast-close]')!
    expect(closeBtn.tagName).toBe('BUTTON')
    expect(closeBtn.getAttribute('aria-label')).toBe('关闭通知')

    const parentKeydown = vi.fn()
    hostEl.addEventListener('keydown', parentKeydown)
    closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(parentKeydown).not.toHaveBeenCalled()

    closeBtn.click()
    await nextTick()
    vi.advanceTimersByTime(160)
    await nextTick()
    expect(service.entries.value).toHaveLength(0)
    unregister()
  })

  it('mounts an isolated Shadow DOM host singleton via mountHostToast()', async () => {
    const svc = createToastService()
    const first = mountHostToast({
      id: 'test-shadow-toast-host',
      service: svc,
      theme: 'dark',
      styles: '.ui-toast { color: red; }',
    })
    cleanups.push(first.unmount)

    const second = mountHostToast({ id: 'test-shadow-toast-host', service: svc })
    expect(second).toBe(first)
    expect(first.shadowRoot.querySelector('[data-theme="dark"]')).toBeTruthy()

    svc.warning('当前未支持文件夹下载')
    await nextTick()
    expect(first.shadowRoot.querySelector('[data-ui-toast]')?.textContent).toContain('当前未支持文件夹下载')

    first.unmount()
    expect(document.getElementById('test-shadow-toast-host')).toBeNull()
  })

  it('teleports viewport inside top native modal dialog so toast controls escape modal inertness', async () => {
    const origShowModal = HTMLDialogElement.prototype.showModal
    const origClose = HTMLDialogElement.prototype.close
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }

    try {
      const container = document.createElement('div')
      document.body.append(container)
      const modalService = createModalService({
        messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
        onError: (err) => { throw err },
      })
      const toastService = createToastService()
      const app = createApp({
        render: () => h(ModalHost, { service: modalService }, {
          default: () => h(ToastHost, { service: toastService }),
        }),
      })
      app.mount(container)
      cleanups.push(() => {
        app.unmount()
        container.remove()
      })

      modalService.open({ title: '测试弹窗', content: () => h('p', '内容') })
      await nextTick()
      await Promise.resolve()
      await nextTick()

      toastService.error('弹窗内通知')
      await nextTick()

      const openDialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
      expect(openDialog).toBeTruthy()
      expect(openDialog.querySelector('[data-ui-toast-host]')).toBeTruthy()
      expect(openDialog.querySelector('[data-ui-toast]')?.textContent).toContain('弹窗内通知')
      app.unmount()
      container.remove()
    }
    finally {
      HTMLDialogElement.prototype.showModal = origShowModal
      HTMLDialogElement.prototype.close = origClose
    }
  })
})
