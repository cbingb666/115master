// @vitest-environment jsdom
import type { Core, Share } from '@115master/drive115'
import type { TranscodeApi, TranscodeSingleTarget } from '@/transcode'
import { Api } from '@115master/drive115'
import { createModalService, ModalHost } from '@115master/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import {
  clearTranscodePushed,
  MAPLE_COIN_RECHARGE_URL,
  TRANSCODE_BATCH_LIMIT,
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
    name: 'sample.mp4',
    ...overrides,
  }
}

function makeFile(fid: string, overrides: Partial<Share.Entity.FileItem> = {}): Share.Entity.FileItem {
  return {
    fc: 1,
    fid,
    n: `video-${fid}.mp4`,
    ns: `video-${fid}.mp4`,
    m: 0,
    pc: `pick-${fid}`,
    s: 1024,
    t: 1700000000,
    tu: 1700000000,
    play_long: 60,
    current_time: 0,
    sha: fid.padStart(40, '0'),
    iv: 1,
    ico: 'mp4',
    pid: '0',
    vdi: 0,
    is_top: 0,
    u: '',
    score: 0,
    ...overrides,
  }
}

function okSubmission(): Core.Drive115Response<Api.VideoApi.Res.TranscodeSubmission> {
  return { state: true, code: 0, message: '' }
}

function createApi() {
  const api = {
    accelerateTranscode: vi.fn<TranscodeApi['accelerateTranscode']>(async () => okSubmission()),
    batchAccelerateTranscode: vi.fn<TranscodeApi['batchAccelerateTranscode']>(async () => okSubmission()),
    getTranscodeCandidates: vi.fn<TranscodeApi['getTranscodeCandidates']>(async () => ({
      state: true,
      code: 0,
      message: '',
      count: 3,
      data: ['1001', '1002', '1003'],
    })),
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
      file_name: 'sample.mp4',
      file_size: '1024',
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
  it('submits single VIP acceleration together with same-directory candidates', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      input: { kind: 'single', target: makeTarget() },
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('顺便批量 VIP 加速同目录视频')
      expect(document.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true')
      expect(findButton('加速共 3 个视频')).toBeDefined()
    })

    findButton('加速共 3 个视频')!.click()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('已提交 3 个视频加速转码')
      expect(findButton('完成')).toBeDefined()
    })

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({
      submitted: true,
      count: 3,
      singlePushed: true,
    })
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
      input: { kind: 'single', target: makeTarget() },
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

    expect(document.body.textContent).toContain('确认后将扣除 100 枫币')
    findButton('确认扣除 100 枫币')!.click()

    await vi.waitFor(() => {
      const alert = document.querySelector('[role="alert"]')
      expect(alert?.textContent).toContain('枫币不足')
      const link = alert?.querySelector<HTMLAnchorElement>('a')
      expect(link?.getAttribute('href')).toBe(MAPLE_COIN_RECHARGE_URL)
      expect(link?.textContent?.trim()).toBe('前往充值枫币')
    })

    findButton('取消')!.click()
    await expect(outcome).resolves.toEqual({
      submitted: false,
      count: 0,
      singlePushed: false,
    })
  })

  it('auto-chunks large batches, displays skipped items, and retries only failed chunks', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()
    api.batchAccelerateTranscode
      .mockResolvedValueOnce(okSubmission())
      .mockResolvedValueOnce({ state: false, code: 500, message: '第二批失败' })
      .mockResolvedValueOnce(okSubmission())

    const items: Share.Entity.FilesItem[] = [
      ...Array.from({ length: TRANSCODE_BATCH_LIMIT + 2 }, (_, index) => makeFile(String(3000 + index))),
      makeFile('4001', { vdi: 4, n: 'done.mp4' }),
      {
        fc: 0,
        cid: '9001',
        n: '文件夹',
        ns: '文件夹',
        m: 0,
        pc: '',
        s: 0,
        t: 0,
        tu: 0,
        play_long: 0,
        current_time: 0,
        sha: '',
        iv: 0,
        ico: 'folder',
        pid: '0',
        is_top: 0,
        u: '',
        score: 0,
      },
    ]

    const outcome = openTranscodeDialog({
      input: { kind: 'batch', items },
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('52 个')
      expect(document.body.textContent).toContain('1 个已转码、1 个非视频')
      expect(document.body.textContent).toContain('第 1 批（50 个文件）')
      expect(document.body.textContent).toContain('第 2 批（2 个文件）')
    })

    findButton('开始批量加速（52 个）')!.click()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('第二批失败')
      expect(document.querySelector('progress')?.getAttribute('value')).toBe('50')
      expect(findButton('重试剩余批次')).toBeDefined()
    })

    findButton('重试剩余批次')!.click()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('已提交 52 个视频加速转码')
      expect(findButton('完成')).toBeDefined()
    })

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({
      submitted: true,
      count: 52,
      singlePushed: false,
    })
  })

  it('shows empty status feedback when no selected videos need acceleration', async () => {
    const modal = setupModal()
    await nextTick()
    const api = createApi()

    const outcome = openTranscodeDialog({
      input: { kind: 'batch', items: [makeFile('5001', { vdi: 5 })] },
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('所选文件均已转码或已在加速队列中')
      expect(findButton('完成')).toBeDefined()
    })

    findButton('完成')!.click()
    await expect(outcome).resolves.toEqual({
      submitted: false,
      count: 0,
      singlePushed: false,
    })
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
      input: { kind: 'single', target: makeTarget() },
      api,
      modal,
    })

    await vi.waitFor(() => {
      expect(findButton('加速共 3 个视频')).toBeDefined()
    })

    findButton('加速共 3 个视频')!.click()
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

    await expect(outcome).resolves.toEqual({
      submitted: true,
      count: 3,
      singlePushed: true,
    })
  })
})
