// @vitest-environment jsdom

import { createModalService, ModalHost, Popup, PopupHost, setMotionPreference } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = false },
    },
  })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

function createService() {
  return createModalService({
    messages: {
      confirm: '确认',
      cancel: '取消',
      inputLabel: '输入',
      requiredError: '必填',
    },
    onError: () => {},
  })
}

describe('popup with ModalHost', () => {
  it('defers Escape and outside clicks to an active modal outside the popup and resumes afterward', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const service = createService()
    const popupOpen = ref(true)
    const popupClose = vi.fn()
    const confirm = vi.fn()
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(Popup, {
            'open': popupOpen.value,
            'point': { x: 16, y: 16 },
            'aria-label': 'Filter panel',
            'onUpdate:open': (value: boolean) => popupOpen.value = value,
            'onClose': popupClose,
          }, {
            default: () => h('div', 'Draft content'),
          }),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)
    await vi.waitFor(() => expect(container.querySelector('[data-ui-popup]')).not.toBeNull())

    const handle = service.open({
      title: 'Edit tag',
      content: () => h('input', { 'aria-label': 'Tag name', 'value': 'Movie' }),
      onConfirm: confirm,
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    await nextTick()

    const confirmButton = [...container.querySelectorAll('dialog button')]
      .find(button => button.textContent?.includes('确认')) as HTMLButtonElement | undefined
    if (!confirmButton)
      throw new Error('确认按钮未渲染')

    confirmButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
    confirmButton.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }))
    confirmButton.click()
    await handle.closed
    await nextTick()

    expect(confirm).toHaveBeenCalledOnce()
    expect(popupOpen.value).toBe(true)
    expect(popupClose).not.toHaveBeenCalled()

    const escapeHandle = service.open({
      title: 'Delete tag',
      content: 'Confirm delete?',
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    await nextTick()

    const dialog = container.querySelector('dialog')!
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await escapeHandle.closed
    await nextTick()

    expect(popupOpen.value).toBe(true)
    expect(popupClose).not.toHaveBeenCalled()

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()

    expect(popupOpen.value).toBe(false)
    expect(popupClose).toHaveBeenCalledExactlyOnceWith('escape')
  })

  it('keeps handling Escape and outside clicks when the popup is teleported inside the active modal', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const service = createService()
    const menuOpen = ref(false)
    const menuClose = vi.fn()
    const target = ref<HTMLElement>()
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(Popup, {
            'open': menuOpen.value,
            'point': { x: 20, y: 20 },
            'to': target.value,
            'aria-label': 'Row actions',
            'onUpdate:open': (value: boolean) => menuOpen.value = value,
            'onClose': menuClose,
          }, {
            default: () => h('button', { type: 'button' }, '编辑'),
          }),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)

    service.open({
      title: 'Tag files',
      content: () => h('div', { class: 'modal-body' }, 'Body'),
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    const dialog = container.querySelector('dialog')!
    target.value = dialog
    menuOpen.value = true
    await vi.waitFor(() => expect(dialog.querySelector('[data-ui-popup]')).not.toBeNull())

    const popup = dialog.querySelector<HTMLElement>('[data-ui-popup]')!
    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()

    expect(menuOpen.value).toBe(false)
    expect(menuClose).toHaveBeenCalledExactlyOnceWith('escape')
    expect(dialog.open).toBe(true)
  })
})

describe('popup leave lifecycle, overlap, and custom transitions', () => {
  function stubPopupTransitionDuration(duration: string) {
    const original = window.getComputedStyle
    return vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const style = original.call(window, el, pseudo)
      if (!el.hasAttribute('data-ui-popup'))
        return style
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'transitionDuration')
            return duration
          if (prop === 'transitionDelay')
            return '0s'
          if (prop === 'animationDuration')
            return '0s'
          if (prop === 'animationDelay')
            return '0s'
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    })
  }

  async function finishEnterTransition(
    popup: HTMLElement,
    classes: { active: string, from: string },
  ) {
    await vi.waitFor(() => {
      expect(
        !popup.classList.contains(classes.active) || !popup.classList.contains(classes.from),
      ).toBe(true)
    })
    if (popup.classList.contains(classes.active))
      popup.dispatchEvent(new Event('transitionend'))
  }

  async function waitForLeaveTransitionActive(
    popup: HTMLElement,
    classes: { from: string, to: string },
  ) {
    await vi.waitFor(() => {
      expect(popup.classList.contains(classes.from)).toBe(false)
      expect(popup.classList.contains(classes.to)).toBe(true)
    })
  }

  it('emits closed immediately, keeps positioner pointer-events-none and inert during leave, and unmounts cleanly on afterLeave', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('1s')
    const events: string[] = []
    const open = ref(false)
    const triggerRef = ref<HTMLButtonElement>()

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => [
            h('button', {
              ref: triggerRef,
              type: 'button',
              onClick: () => open.value = !open.value,
            }, 'Toggle'),
            h(Popup, {
              'open': open.value,
              'anchor': triggerRef.value,
              'aria-label': 'Sample panel',
              'onUpdate:open': (value: boolean) => open.value = value,
              'onClosed': () => events.push('closed'),
              'onAfterLeave': () => events.push('afterLeave'),
            }, {
              default: () => h('div', 'Panel body'),
            }),
          ],
        }),
      })
      apps.push(app)
      app.mount(container)

      const trigger = container.querySelector<HTMLButtonElement>('button')!
      trigger.focus()
      open.value = true
      await vi.waitFor(() => expect(container.querySelector('[data-ui-popup]')).not.toBeNull())

      const popup = container.querySelector<HTMLElement>('[data-ui-popup]')!
      const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')!
      expect(positioner.classList.contains('pointer-events-none')).toBe(false)
      expect(positioner.hasAttribute('inert')).toBe(false)
      await finishEnterTransition(popup, { active: 'duration-100', from: 'opacity-0' })

      open.value = false
      await nextTick()

      expect(events).toEqual(['closed'])
      expect(container.querySelector('[data-ui-popup-positioner]')).toBe(positioner)
      expect(positioner.classList.contains('pointer-events-none')).toBe(true)
      expect(positioner.hasAttribute('inert')).toBe(true)
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger))
      await waitForLeaveTransitionActive(popup, { from: 'opacity-100', to: 'opacity-0' })

      popup.dispatchEvent(new Event('transitionend'))
      await nextTick()

      expect(events).toEqual(['closed', 'afterLeave'])
      expect(container.querySelector('[data-ui-popup]')).toBeNull()
      expect(container.querySelector('[data-ui-popup-positioner]')).toBeNull()
    }
    finally {
      styleSpy.mockRestore()
    }
  })

  it('handles rapid close-then-reopen before leave completes without getting stuck closed', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('1s')
    const afterLeave = vi.fn()
    const onClose = vi.fn()
    const open = ref(true)

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => h(Popup, {
            'open': open.value,
            'point': { x: 24, y: 24 },
            'aria-label': 'Morph panel',
            'onUpdate:open': (value: boolean) => open.value = value,
            'onClose': onClose,
            'onAfterLeave': afterLeave,
          }, {
            default: () => h('div', 'Live body'),
          }),
        }),
      })
      apps.push(app)
      app.mount(container)
      await vi.waitFor(() => expect(container.querySelector('[data-ui-popup]')).not.toBeNull())

      open.value = false
      await nextTick()
      expect(container.querySelector('[data-ui-popup-positioner]')?.classList.contains('pointer-events-none')).toBe(true)

      open.value = true
      await nextTick()

      const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')
      expect(positioner).not.toBeNull()
      expect(positioner!.classList.contains('pointer-events-none')).toBe(false)
      expect(positioner!.hasAttribute('inert')).toBe(false)
      expect(container.querySelector('[data-ui-popup]')).not.toBeNull()
      expect(afterLeave).not.toHaveBeenCalled()

      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await nextTick()
      expect(open.value).toBe(false)
      expect(onClose).toHaveBeenCalledExactlyOnceWith('escape')
    }
    finally {
      styleSpy.mockRestore()
    }
  })

  it('positions over the anchor top edge with overlap and applies a custom transition name cleanly', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('1s')
    const widthSpy = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280)
    const heightSpy = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    const open = ref(false)
    const anchorRef = ref<HTMLDivElement>()
    const afterLeave = vi.fn()

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => [
            h('div', { ref: anchorRef, class: 'anchor-box' }, 'Anchor'),
            h(Popup, {
              'open': open.value,
              'anchor': anchorRef.value,
              'placement': 'bottom-start',
              'overlap': true,
              'material': 'none',
              'transition': 'custom-morph',
              'aria-label': 'Overlapping panel',
              'onUpdate:open': (value: boolean) => open.value = value,
              'onAfterLeave': afterLeave,
            }, {
              default: () => h('div', 'Expanded'),
            }),
          ],
        }),
      })
      apps.push(app)
      app.mount(container)

      const anchorEl = container.querySelector<HTMLDivElement>('.anchor-box')!
      vi.spyOn(anchorEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(48, 120, 180, 42))

      open.value = true
      await vi.waitFor(() => {
        const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')
        expect(positioner?.style.transform).toBe('translate(48px, 120px)')
      })

      const popup = container.querySelector<HTMLElement>('[data-ui-popup]')!
      expect(popup.classList.contains('custom-morph-enter-active')).toBe(true)
      expect(popup.classList.contains('scale-95')).toBe(false)
      expect(popup.classList.contains('ui-surface-floating')).toBe(false)

      await finishEnterTransition(popup, {
        active: 'custom-morph-enter-active',
        from: 'custom-morph-enter-from',
      })
      open.value = false
      await nextTick()

      expect(popup.classList.contains('custom-morph-leave-active')).toBe(true)
      await waitForLeaveTransitionActive(popup, {
        from: 'custom-morph-leave-from',
        to: 'custom-morph-leave-to',
      })

      popup.dispatchEvent(new Event('transitionend'))
      await nextTick()

      expect(afterLeave).toHaveBeenCalledOnce()
      expect(container.querySelector('[data-ui-popup-positioner]')).toBeNull()
    }
    finally {
      styleSpy.mockRestore()
      widthSpy.mockRestore()
      heightSpy.mockRestore()
    }
  })

  it('closes immediately without waiting for leave transition when reduced motion is active', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('0.2s')
    const events: string[] = []
    const open = ref(true)
    setMotionPreference('reduce')

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => h(Popup, {
            'open': open.value,
            'point': { x: 20, y: 20 },
            'aria-label': 'Reduced motion panel',
            'onUpdate:open': (value: boolean) => open.value = value,
            'onClosed': () => events.push('closed'),
            'onAfterLeave': () => events.push('afterLeave'),
          }, {
            default: () => h('div', 'Body'),
          }),
        }),
      })
      apps.push(app)
      app.mount(container)
      await vi.waitFor(() => expect(container.querySelector('[data-ui-popup]')).not.toBeNull())

      open.value = false
      await nextTick()

      expect(events).toEqual(['closed', 'afterLeave'])
      expect(container.querySelector('[data-ui-popup]')).toBeNull()
      expect(container.querySelector('[data-ui-popup-positioner]')).toBeNull()
    }
    finally {
      setMotionPreference('system')
      styleSpy.mockRestore()
    }
  })

  it('overlaps horizontal placements by anchor width', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const widthSpy = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280)
    const heightSpy = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    const open = ref(false)
    const anchorRef = ref<HTMLDivElement>()

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => [
            h('div', { ref: anchorRef, class: 'anchor-box' }, 'Anchor'),
            h(Popup, {
              'open': open.value,
              'anchor': anchorRef.value,
              'placement': 'left-start',
              'overlap': true,
              'aria-label': 'Horizontal overlap',
              'onUpdate:open': (value: boolean) => open.value = value,
            }, {
              default: () => h('div', 'Side body'),
            }),
          ],
        }),
      })
      apps.push(app)
      app.mount(container)

      const anchorEl = container.querySelector<HTMLDivElement>('.anchor-box')!
      vi.spyOn(anchorEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 100, 100, 40))

      open.value = true
      await vi.waitFor(() => {
        const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')
        expect(positioner?.style.transform).toBe('translate(400px, 100px)')
      })
    }
    finally {
      widthSpy.mockRestore()
      heightSpy.mockRestore()
    }
  })

  it('emits afterLeave when closed before the popup surface mounts', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const open = ref(true)
    const afterLeave = vi.fn()
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(Popup, {
          'open': open.value,
          'point': { x: 20, y: 20 },
          'aria-label': 'Early close panel',
          'onUpdate:open': (value: boolean) => open.value = value,
          'onAfterLeave': afterLeave,
        }, {
          default: () => h('div', 'Body'),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)
    open.value = false
    await vi.waitFor(() => expect(afterLeave).toHaveBeenCalledOnce())
    expect(container.querySelector('[data-ui-popup-positioner]')).toBeNull()
  })

  it('keeps the leaving position frozen when point resets to origin on close and repositions on reopen', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('1s')
    const widthSpy = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280)
    const heightSpy = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    const menu = ref<{ x: number, y: number } | null>({ x: 420, y: 260 })
    const afterLeave = vi.fn()

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => h(Popup, {
            'point': menu.value ?? { x: 0, y: 0 },
            'open': menu.value !== null,
            'gap': 0,
            'aria-label': 'File actions',
            'onUpdate:open': (value: boolean) => {
              if (!value)
                menu.value = null
            },
            'onAfterLeave': afterLeave,
          }, {
            default: () => h('div', 'Action list'),
          }),
        }),
      })
      apps.push(app)
      app.mount(container)

      await vi.waitFor(() => {
        const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')
        expect(positioner?.style.transform).toBe('translate(420px, 260px)')
      })

      const popup = container.querySelector<HTMLElement>('[data-ui-popup]')!
      const positioner = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')!
      await finishEnterTransition(popup, { active: 'duration-100', from: 'opacity-0' })

      menu.value = null
      await nextTick()
      await waitForLeaveTransitionActive(popup, { from: 'opacity-100', to: 'opacity-0' })

      expect(positioner.classList.contains('pointer-events-none')).toBe(true)
      expect(positioner.style.transform).toBe('translate(420px, 260px)')

      popup.dispatchEvent(new Event('transitionend'))
      await nextTick()
      expect(afterLeave).toHaveBeenCalledOnce()
      expect(container.querySelector('[data-ui-popup-positioner]')).toBeNull()

      menu.value = { x: 180, y: 140 }
      await vi.waitFor(() => {
        const reopened = container.querySelector<HTMLElement>('[data-ui-popup-positioner]')
        expect(reopened?.style.transform).toBe('translate(180px, 140px)')
      })
    }
    finally {
      styleSpy.mockRestore()
      widthSpy.mockRestore()
      heightSpy.mockRestore()
    }
  })

  it('keeps the leaving position and modal teleport target frozen when anchor clears and detaches on close', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const styleSpy = stubPopupTransitionDuration('1s')
    const widthSpy = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280)
    const heightSpy = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
    const service = createService()
    const overlay = ref<{ anchor: HTMLElement }>()
    const showRow = ref(true)
    const triggerRef = ref<HTMLButtonElement>()

    try {
      const app = createApp({
        setup: () => () => h(PopupHost, null, {
          default: () => h(ModalHost, { service }, {
            default: () => h(Popup, {
              'open': Boolean(overlay.value),
              'anchor': overlay.value?.anchor,
              'point': { x: 0, y: 0 },
              'gap': overlay.value?.anchor ? 8 : 0,
              'aria-label': 'Task actions',
              'onUpdate:open': (value: boolean) => {
                if (!value)
                  overlay.value = undefined
              },
            }, {
              default: () => h('div', 'Task menu'),
            }),
          }),
        }),
      })
      apps.push(app)
      app.mount(container)

      service.open({
        title: 'Tasks',
        content: () => showRow.value
          ? h('button', { ref: triggerRef, type: 'button' }, 'More')
          : null,
      })
      await vi.waitFor(() => expect(triggerRef.value).toBeInstanceOf(HTMLButtonElement))

      const dialog = container.querySelector<HTMLDialogElement>('dialog')!
      const trigger = triggerRef.value!
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(320, 180, 32, 32))

      overlay.value = { anchor: trigger }
      await vi.waitFor(() => {
        const positioner = dialog.querySelector<HTMLElement>('[data-ui-popup-positioner]')
        expect(positioner?.style.transform).toBe('translate(320px, 220px)')
      })

      const popup = dialog.querySelector<HTMLElement>('[data-ui-popup]')!
      const positioner = dialog.querySelector<HTMLElement>('[data-ui-popup-positioner]')!
      await finishEnterTransition(popup, { active: 'duration-100', from: 'opacity-0' })

      overlay.value = undefined
      showRow.value = false
      await nextTick()
      await waitForLeaveTransitionActive(popup, { from: 'opacity-100', to: 'opacity-0' })

      expect(dialog.contains(positioner)).toBe(true)
      expect(positioner.style.transform).toBe('translate(320px, 220px)')

      popup.dispatchEvent(new Event('transitionend'))
      await nextTick()
      expect(dialog.querySelector('[data-ui-popup-positioner]')).toBeNull()
    }
    finally {
      styleSpy.mockRestore()
      widthSpy.mockRestore()
      heightSpy.mockRestore()
    }
  })
})

it('emits opened once for an initially open popup', async () => {
  const onOpened = vi.fn()
  const app = createApp({
    setup: () => () => h(PopupHost, null, {
      default: () => h(Popup, { 'open': true, 'point': { x: 0, y: 0 }, onOpened, 'aria-label': 'Preview' }),
    }),
  })
  apps.push(app)
  app.mount(document.createElement('div'))
  await nextTick()
  expect(onOpened).toHaveBeenCalledOnce()
})
