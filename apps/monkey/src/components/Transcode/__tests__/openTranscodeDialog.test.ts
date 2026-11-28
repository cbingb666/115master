// @vitest-environment jsdom
import type { Core } from '@115master/drive115'
import type { TranscodeApi, TranscodeSingleTarget } from '@/transcode'
import { Api } from '@115master/drive115'
import { createModalService, ModalHost } from '@115master/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import {
  clearTranscodePushed,
  MAPLE_COIN_RECHARGE_URL,
} from '@/transcode'
import { openTranscodeDialog } from '../openTranscodeDialog'

const INSUFFICIENT_COINS_CODE = String(Api.VideoApi.CONSTANT.TRANSCODE_INSUFFICIENT_COINS_CODE)

let app: ReturnType<typeof createApp> | undefined
const methods = ['showModal', 'close'] as const
const descriptors = methods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name))

function setupModal() {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (cause) => { throw cause },
  })
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(ModalHost, { service: modal }) })
  app.mount(host)
  return modal
}

function makeTarget(overrides: Partial<TranscodeSingleTarget> = {}): TranscodeSingleTarget {
  return {
    fileId: '1001',
    pickcode: 'pick-1001',
    sha1: 'a'.repeat(40),
    name: 'sample.mkv',
    ...overrides,
  }
}

function okSubmission(): Core.Drive115Response<Api.VideoApi.Res.TranscodeSubmission> {
  return { state: true, code: 0, message: '' }
}

function createApi() {
  const api = {
    accelerateTranscode: vi.fn<TranscodeApi['accelerateTranscode']>(async () => okSubmission()),
    getFilesVideo: vi.fn<TranscodeApi['getFilesVideo']>(async () => ({
      state: true,
      code: 0,
      message: '',
      inlay_power: 0,
      video_push_state: false,
      download_url: [],
      file_status: 0,
      thumb_url: '',
      video_url: '',
      video_url_demo: '',
      definition_list: {},
      multitrack_list: [],
      subtitle_info: [],
      outline_info: [],
      pick_code: 'pick-1001',
      file_name: 'sample.mkv',
      file_size: '2097152',
      parent_id: '0',
      file_id: '1001',
      is_mark: '0',
      sha1: 'a'.repeat(40),
      audio_list: '',
      user_def: 0,
      user_rotate: 0,
      user_turn: 0,
    })),
  } satisfies TranscodeApi
  return api
}

function findButton(label: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    button => button.textContent?.trim() === label,
  )
}

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ''
  clearTranscodePushed()
  vi.restoreAllMocks()
  methods.forEach((name, index) => {
    const descriptor = descriptors[index]
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  })
})

describe('openTranscodeDialog', () => {
  it('submits single VIP acceleration and hides channel picker upon completion', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      target: makeTarget(),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.querySelector('[data-transcode-status="untranscoded"]')?.textContent?.trim()).toBe('未转码')
      expect(document.body.textContent).toContain('VIP 加速')
      expect(document.body.textContent).toContain('年费 VIP 及以上可用，免费提交')
      expect(document.body.textContent).toContain('枫币加速')
      expect(document.body.textContent).toContain('每次消耗 100 枫币')
      expect(document.querySelector('[role="radiogroup"]')).not.toBeNull()
      const submitBtn = findButton('提交加速')
      expect(submitBtn).toBeDefined()
      expect(submitBtn?.className).toContain('sm:rounded-lg')
      expect(submitBtn?.className).not.toContain('rounded-full')
    })

    expect(document.activeElement?.hasAttribute('data-transcode-dialog-root')).toBe(true)

    findButton('提交加速')!.click()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('已提交加速转码')
      expect(document.querySelector('[role="radiogroup"]')).toBeNull()
      expect(document.querySelector('[data-transcode-status="pushing"]')?.textContent?.trim()).toBe('加速中')
      expect(findButton('完成')).toBeDefined()
    })

    expect(api.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'vip_push', pickcode: 'pick-1001', sha1: 'a'.repeat(40) },
      expect.any(AbortSignal),
    )

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({ submitted: true })
  })

  it('submits paid maple coin acceleration when pay_push is selected', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      target: makeTarget(),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.querySelector('input[type="radio"][value="pay_push"]')).not.toBeNull()
    })

    const payRadio = document.querySelector<HTMLInputElement>('input[type="radio"][value="pay_push"]')!
    payRadio.checked = true
    payRadio.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(findButton('扣除 100 枫币')).toBeDefined()
    findButton('扣除 100 枫币')!.click()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('已提交加速转码')
      expect(findButton('完成')).toBeDefined()
    })

    expect(api.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'pay_push', pickcode: 'pick-1001', sha1: 'a'.repeat(40) },
      expect.any(AbortSignal),
    )

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({ submitted: true })
  })

  it('shows maple coin recharge link on insufficient coins error', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()
    api.accelerateTranscode.mockResolvedValueOnce({
      state: false,
      code: 101679,
      msg_code: INSUFFICIENT_COINS_CODE,
      msg: '枫币不足',
      message: '枫币不足',
    })

    const outcome = openTranscodeDialog({
      target: makeTarget(),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.querySelector('input[type="radio"][value="pay_push"]')).not.toBeNull()
    })

    const payRadio = document.querySelector<HTMLInputElement>('input[type="radio"][value="pay_push"]')!
    payRadio.checked = true
    payRadio.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    findButton('扣除 100 枫币')!.click()

    await vi.waitFor(() => {
      const alert = document.querySelector('[role="alert"]')
      expect(alert?.textContent).toContain('枫币不足')
      const link = alert?.querySelector<HTMLAnchorElement>('a')
      expect(link?.getAttribute('href')).toBe(MAPLE_COIN_RECHARGE_URL)
      expect(link?.textContent?.trim()).toBe('前往充值枫币')
    })

    findButton('取消')!.click()
    await expect(outcome).resolves.toEqual({ submitted: false })
  })

  it('renders pushing state without channel picker and resolves submitted=false', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      target: makeTarget({ alreadyPushing: true }),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.querySelector('[data-transcode-status="pushing"]')?.textContent?.trim()).toBe('加速中')
      expect(document.body.textContent).toContain('该视频已在加速队列中')
      expect(document.querySelector('[role="radiogroup"]')).toBeNull()
      expect(findButton('完成')).toBeDefined()
    })

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({ submitted: false })
  })

  it('renders transcoded state without channel picker and resolves submitted=false', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      target: makeTarget({ alreadyTranscoded: true }),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.querySelector('[data-transcode-status="transcoded"]')?.textContent?.trim()).toBe('已转码')
      expect(document.body.textContent).toContain('该视频已完成转码')
      expect(document.querySelector('[role="radiogroup"]')).toBeNull()
      expect(findButton('完成')).toBeDefined()
    })

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({ submitted: false })
  })

  it('prevents dismissing the dialog via Escape while submission is in flight', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()
    let finishSubmit!: (value: Core.Drive115Response<Api.VideoApi.Res.TranscodeSubmission>) => void
    api.accelerateTranscode.mockImplementationOnce(() => new Promise((resolve) => {
      finishSubmit = resolve
    }))

    const outcome = openTranscodeDialog({
      target: makeTarget(),
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(findButton('提交加速')).toBeDefined()
    })

    findButton('提交加速')!.click()
    await vi.waitFor(() => {
      expect(findButton('取消')?.disabled).toBe(true)
    })

    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
    expect(dialog).not.toBeNull()
    dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    dialog!.dispatchEvent(new Event('cancel', { cancelable: true }))
    await nextTick()
    expect(document.querySelector('dialog[open]')).not.toBeNull()

    finishSubmit(okSubmission())
    await vi.waitFor(() => {
      expect(findButton('完成')).toBeDefined()
    })
    findButton('完成')!.click()

    await expect(outcome).resolves.toEqual({ submitted: true })
  })
})
