// @vitest-environment jsdom

import type { DialogCloseReason, ModalHandle } from '@115master/ui'
import type { App, Component, VNodeChild } from 'vue'
import { createModalService, ModalHost, setMotionPreference } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  mounted: true,
}))

vi.hoisted(() => {
  class MediaErrorStub {
    static readonly MEDIA_ERR_ABORTED = 1
    static readonly MEDIA_ERR_NETWORK = 2
    static readonly MEDIA_ERR_DECODE = 3
    static readonly MEDIA_ERR_SRC_NOT_SUPPORTED = 4
  }

  Object.defineProperty(globalThis, 'MediaError', {
    configurable: true,
    value: MediaErrorStub,
  })
})

vi.mock('@/app/modal', () => ({
  appModal: mocks,
}))

const apps: App[] = []
const decodeImage = vi.fn<(src: string) => Promise<void>>()
let popupHost: Component

function deferred() {
  let settle!: (value: { reason: DialogCloseReason }) => void
  const closed = new Promise<{ reason: DialogCloseReason }>((resolve) => {
    settle = resolve
  })
  const handle: ModalHandle = {
    closed,
    close: vi.fn(() => settle({ reason: 'programmatic' })),
    destroy: vi.fn(() => settle({ reason: 'destroy' })),
  }

  return { handle, settle: (reason: DialogCloseReason) => settle({ reason }) }
}

function api() {
  return {
    getCaptchaSign: vi.fn().mockResolvedValue('captcha-sign'),
    getCaptchaImage: vi.fn((type: string, id?: number, nonce?: number) => (
      `https://captchaapi.115.com/image?type=${type}&id=${id ?? ''}&nonce=${nonce}`
    )),
    verifyCaptcha: vi.fn().mockResolvedValue({ state: true, message: '' }),
  }
}

function mount(content: () => VNodeChild) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(defineComponent({
    setup: () => () => h(popupHost, null, { default: content }),
  }))
  app.mount(root)
  apps.push(app)
  return root
}

function button(root: ParentNode, name: string) {
  return [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.textContent?.trim() === name)
}

function select(root: ParentNode, values: number[]) {
  values.forEach((value) => {
    root.querySelector<HTMLButtonElement>(`[data-captcha-candidate="${value}"]`)?.click()
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.mounted = true
  document.body.innerHTML = ''
  popupHost = (await import('@115master/ui')).PopupHost
  setMotionPreference('standard')
  decodeImage.mockResolvedValue(undefined)
  function MockImage() {
    const image = document.createElement('img')
    Object.defineProperties(image, {
      decode: { value: () => decodeImage(image.src) },
      naturalWidth: { value: 255 },
      naturalHeight: { value: 100 },
    })
    return image
  }
  vi.stubGlobal('Image', MockImage)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)

  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  setMotionPreference('system')
})

describe('captcha dialog', () => {
  it('每次删除只移除最后一个字，并保留之前的选择顺序', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = deferred()
    const captcha = api()
    mocks.open.mockReturnValue(service.handle)
    const { showCaptcha } = await import('../captcha')
    const pending = showCaptcha(captcha)
    const root = mount(mocks.open.mock.calls[0]?.[0].content)
    try {
      await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
      const deleteLast = root.querySelector<HTMLButtonElement>('[aria-label="删除最后一个字"]')
      const count = () => root.querySelectorAll('[data-captcha-selected]').length
      expect(deleteLast?.textContent?.trim()).toBe('删除')
      expect(deleteLast?.disabled).toBe(true)

      select(root, [1, 9, 3, 5])
      await nextTick()
      expect(count()).toBe(4)
      expect(deleteLast?.disabled).toBe(false)

      deleteLast?.click()
      await nextTick()
      expect(count()).toBe(3)
      expect(button(root, '确认')?.disabled).toBe(true)

      deleteLast?.click()
      await nextTick()
      expect(count()).toBe(2)

      select(root, [5, 3])
      await nextTick()
      expect(button(root, '确认')?.disabled).toBe(false)
      button(root, '确认')?.click()
      await expect(pending).resolves.toBe(true)
      expect(captcha.verifyCaptcha).toHaveBeenCalledWith({ code: '1953', sign: 'captcha-sign' })
    }
    finally {
      service.settle('programmatic')
      await pending
    }
  })

  it('等题图加载完成后只请求一张候选合图', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = deferred()
    const captcha = api()
    mocks.open.mockReturnValue(service.handle)
    const { showCaptcha } = await import('../captcha')
    let finishPrompt: (() => void) | undefined
    decodeImage.mockImplementation((src) => {
      if (src.includes('type=prompt'))
        return new Promise<void>((resolve) => { finishPrompt = resolve })
      return Promise.resolve()
    })
    const pending = showCaptcha(captcha)
    const root = mount(mocks.open.mock.calls[0]?.[0].content)
    try {
      await vi.waitFor(() => expect(captcha.getCaptchaImage).toHaveBeenCalled())
      expect(captcha.getCaptchaImage.mock.calls.map(([type]) => type)).toEqual(['prompt'])
      finishPrompt?.()
      await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
      select(root, [9])
      await nextTick()
      expect(captcha.getCaptchaImage.mock.calls.map(([type]) => type)).toEqual(['prompt', 'all'])
      expect(root.querySelector('[data-captcha-selected]')).not.toBeNull()
    }
    finally {
      button(root, '稍后')?.click()
      await expect(pending).resolves.toBe(false)
    }
  })

  it('打开 Master 弹窗时焦点落在验证区', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = createModalService({
      messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '此项为必填。' },
      onError: (cause) => { throw cause },
    })
    mocks.open.mockImplementation(service.open)
    mount(() => h(ModalHost, { service }))
    const { showCaptcha } = await import('../captcha')
    const pending = showCaptcha(api())
    try {
      await vi.waitFor(() => expect(document.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
      await nextTick()
      expect(document.querySelector('dialog[aria-label="人机验证"]')).not.toBeNull()
      expect(document.querySelector('[data-app-captcha-challenge]')).toBe(document.activeElement)
    }
    finally {
      button(document, '稍后')?.click()
      await expect(pending).resolves.toBe(false)
    }
  })

  it('在 Master 弹窗中渲染原生点选验证并提交四个序号', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = deferred()
    const captcha = api()
    mocks.open.mockReturnValue(service.handle)
    const { showCaptcha } = await import('../captcha')

    const pending = showCaptcha(captcha)

    expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({
      label: '人机验证',
      showConfirm: false,
      showCancel: false,
      size: 'lg',
      closeOnBackdrop: false,
      history: true,
    }))

    const options = mocks.open.mock.calls[0]?.[0]
    const root = mount(options.content)

    expect(root.querySelector('[data-captcha-loading-layout]')).not.toBeNull()
    await vi.waitFor(() => expect(captcha.getCaptchaSign).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
    expect(root.querySelector('iframe')).toBeNull()
    const prompt = root.querySelector<HTMLImageElement>('img[alt="验证码题目"]')
    expect(prompt).not.toBeNull()
    prompt?.click()
    expect(captcha.getCaptchaSign).toHaveBeenCalledOnce()
    const selection = root.querySelector('[data-captcha-selection]')
    expect(selection).not.toBeNull()

    button(root, '换一组')?.click()
    await vi.waitFor(() => expect(captcha.getCaptchaSign).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))

    select(root, [1])
    await nextTick()
    const chosen = root.querySelector<HTMLButtonElement>('[data-captcha-candidate="1"]')
    expect(chosen?.getAttribute('aria-pressed')).toBe('true')
    chosen?.click()
    await nextTick()
    expect(chosen?.getAttribute('aria-pressed')).toBe('false')
    expect(root.querySelector('[data-captcha-selected]')).toBeNull()

    select(root, [1, 9])
    await nextTick()
    root.querySelector<HTMLButtonElement>('[aria-label="删除已选择文字 1"]')?.click()
    await nextTick()
    expect(chosen?.getAttribute('aria-pressed')).toBe('false')
    expect(root.querySelectorAll('[data-captcha-selected]')).toHaveLength(1)
    root.querySelector<HTMLButtonElement>('[aria-label="删除最后一个字"]')?.click()
    await nextTick()
    expect(root.querySelector('[data-captcha-selected]')).toBeNull()

    select(root, [1, 9, 3, 5])
    await nextTick()
    const candidates = [...root.querySelectorAll<HTMLButtonElement>('[data-captcha-candidate]')]
    expect(candidates.filter(candidate => candidate.disabled)).toHaveLength(6)
    expect([1, 9, 3, 5].every(index => candidates[index]?.disabled === false)).toBe(true)
    await vi.waitFor(() => expect(button(root, '确认')?.disabled).toBe(false))
    button(root, '确认')?.click()

    await expect(pending).resolves.toBe(true)
    expect(captcha.verifyCaptcha).toHaveBeenCalledWith({
      code: '1935',
      sign: 'captcha-sign',
    })
    expect(service.handle.close).toHaveBeenCalledOnce()
  })

  it('减少动画时已选文字可以立即删除，切换偏好也不会留下不可操作状态', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = deferred()
    const captcha = api()
    mocks.open.mockReturnValue(service.handle)
    const { showCaptcha } = await import('../captcha')
    setMotionPreference('reduce')
    const pending = showCaptcha(captcha)
    const root = mount(mocks.open.mock.calls[0]?.[0].content)
    try {
      await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
      select(root, [1])
      await nextTick()
      const remove = () => root.querySelector<HTMLButtonElement>('[aria-label="删除已选择文字 1"]')
      expect(remove()?.disabled).toBe(false)
      remove()?.click()
      await nextTick()
      expect(root.querySelector('[data-captcha-selected]')).toBeNull()

      setMotionPreference('standard')
      select(root, [9])
      await nextTick()
      setMotionPreference('reduce')
      await nextTick()
      expect(remove()?.disabled).toBe(false)
      remove()?.click()
      await nextTick()
      expect(root.querySelector('[data-captcha-selected]')).toBeNull()
    }
    finally {
      service.settle('programmatic')
      await pending
    }
  })

  it('验证失败后展示错误并自动换一组挑战', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const service = deferred()
    const captcha = api()
    captcha.getCaptchaSign
      .mockResolvedValueOnce('first-sign')
      .mockResolvedValueOnce('second-sign')
    captcha.verifyCaptcha.mockResolvedValueOnce({
      state: false,
      message: '验证码错误',
    })
    mocks.open.mockReturnValue(service.handle)
    const { showCaptcha } = await import('../captcha')

    const pending = showCaptcha(captcha)
    const options = mocks.open.mock.calls[0]?.[0]
    const root = mount(options.content)

    await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
    select(root, [0, 1, 2, 3])
    await vi.waitFor(() => expect(button(root, '确认')?.disabled).toBe(false))
    button(root, '确认')?.click()

    await vi.waitFor(() => expect(captcha.getCaptchaSign).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(root.textContent).toContain('验证码错误'))
    expect(captcha.verifyCaptcha).toHaveBeenCalledWith({ code: '0123', sign: 'first-sign' })
    expect(button(root, '确认')?.disabled).toBe(true)

    await vi.waitFor(() => expect(root.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
    select(root, [4, 5, 6, 7])
    await vi.waitFor(() => expect(button(root, '确认')?.disabled).toBe(false))
    button(root, '确认')?.click()
    await expect(pending).resolves.toBe(true)
    expect(captcha.verifyCaptcha).toHaveBeenLastCalledWith({ code: '4567', sign: 'second-sign' })
  })

  it('同一时间只打开一次，取消后可以重新打开', async () => {
    document.body.innerHTML = '<div id="my-app"></div>'
    const firstService = deferred()
    const secondService = deferred()
    const captcha = api()
    mocks.open
      .mockReturnValueOnce(firstService.handle)
      .mockReturnValueOnce(secondService.handle)
    const { showCaptcha } = await import('../captcha')

    const first = showCaptcha(captcha)
    const duplicate = showCaptcha(captcha)
    const firstOptions = mocks.open.mock.calls[0]?.[0]
    const firstRoot = mount(firstOptions.content)

    expect(duplicate).toBe(first)
    expect(mocks.open).toHaveBeenCalledOnce()
    button(firstRoot, '稍后')?.click()
    await expect(first).resolves.toBe(false)

    const reopened = showCaptcha(captcha)

    expect(mocks.open).toHaveBeenCalledTimes(2)
    secondService.settle('escape')
    await expect(reopened).resolves.toBe(false)
  })

  it.each([false, true])('modalHost 尚未挂载时使用独立弹窗，应用根节点已存在=%s', async (rootExists) => {
    mocks.mounted = false
    if (rootExists)
      document.body.innerHTML = '<div id="my-app"></div>'
    const captcha = api()
    const { showCaptcha } = await import('../captcha')

    const pending = showCaptcha(captcha)
    const host = document.querySelector<HTMLElement>('[data-app-captcha="host"]')
    const shadow = host?.shadowRoot

    expect(host).not.toBeNull()
    expect(shadow?.querySelector('iframe')).toBeNull()
    expect(document.querySelector('script[data-app-captcha="show911"]')).toBeNull()
    await vi.waitFor(() => expect(shadow?.querySelectorAll('[data-captcha-candidate]')).toHaveLength(10))
    expect(shadow?.querySelector('dialog')?.getAttribute('open')).not.toBeNull()
    expect(shadow?.textContent).not.toContain('请验证账号')
    await nextTick()
    expect(shadow?.querySelector('[data-app-captcha-challenge]')).toBe(shadow?.activeElement)

    select(shadow!, [2, 4, 6, 8])
    await vi.waitFor(() => expect(button(shadow!, '确认')?.disabled).toBe(false))
    button(shadow!, '确认')?.click()

    await expect(pending).resolves.toBe(true)
    expect(captcha.verifyCaptcha).toHaveBeenCalledWith({ code: '2468', sign: 'captcha-sign' })
    await vi.waitFor(() => {
      expect(document.querySelector('[data-app-captcha="host"]')).toBeNull()
    })
  })
})
