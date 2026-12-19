import type { Core } from '@115master/drive115'
import type { TranscodeApi, TranscodeSingleTarget } from '..'
import { Api } from '@115master/drive115'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearTranscodePushed,
  createSingleTranscodeController,
  isTranscodePushed,
} from '..'

const INSUFFICIENT_COINS_CODE = String(Api.VideoApi.CONSTANT.TRANSCODE_INSUFFICIENT_COINS_CODE)

function makeTarget(overrides: Partial<TranscodeSingleTarget> = {}): TranscodeSingleTarget {
  return {
    fileId: '1001',
    pickcode: 'pick-1001',
    sha1: 'a'.repeat(40),
    name: 'untranscoded.mp4',
    ...overrides,
  }
}

function okSubmission(): Core.Drive115Response<Api.VideoApi.Res.TranscodeSubmission> {
  return { state: true, code: 0, message: '' }
}

function makeFilesVideo(
  overrides: Partial<Core.Drive115Response<Api.VideoApi.Res.FilesVideo>> = {},
): Core.Drive115Response<Api.VideoApi.Res.FilesVideo> {
  return {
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
    definition_list: undefined,
    multitrack_list: [],
    subtitle_info: [],
    outline_info: [],
    pick_code: 'pick-1001',
    file_name: 'untranscoded.mp4',
    file_size: '2048',
    parent_id: '0',
    file_id: '1001',
    is_mark: '0',
    sha1: 'b'.repeat(40),
    audio_list: '',
    user_def: 0,
    user_rotate: 0,
    user_turn: 0,
    ...overrides,
  }
}

function createMockApi() {
  const accelerateTranscode = vi.fn<TranscodeApi['accelerateTranscode']>(async () => okSubmission())
  const getFilesVideo = vi.fn<TranscodeApi['getFilesVideo']>(async () => makeFilesVideo())

  return {
    api: {
      accelerateTranscode,
      getFilesVideo,
    } satisfies TranscodeApi,
    accelerateTranscode,
    getFilesVideo,
  }
}

afterEach(() => {
  clearTranscodePushed()
  vi.restoreAllMocks()
})

describe('createSingleTranscodeController', () => {
  it('checks status, backfills metadata, and submits VIP acceleration', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(makeTarget({ fileId: '', sha1: '' }), mocks.api)

    await controller.init()

    expect(controller.state.serverStatus).toBe('untranscoded')
    expect(controller.state.target.fileId).toBe('1001')
    expect(controller.state.target.sha1).toBe('b'.repeat(40))

    await controller.submit()

    expect(mocks.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'vip_push', pickcode: 'pick-1001', sha1: 'b'.repeat(40) },
      expect.any(AbortSignal),
    )
    expect(controller.state.phase).toBe('done')
    expect(controller.state.serverStatus).toBe('pushing')
    expect(controller.state.submitted).toBe(true)
    expect(isTranscodePushed({ fileId: '1001', pickcode: 'pick-1001' })).toBe(true)
  })

  it('submits single video with pay_push mode when selected', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(makeTarget(), mocks.api)

    await controller.init()
    controller.setMode('pay_push')
    await controller.submit()

    expect(mocks.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'pay_push', pickcode: 'pick-1001', sha1: 'a'.repeat(40) },
      expect.any(AbortSignal),
    )
    expect(controller.state.phase).toBe('done')
    expect(controller.state.submitted).toBe(true)
  })

  it('awaits pending status check before submit and stops when server reports pushing', async () => {
    const mocks = createMockApi()
    let resolveStatus!: (value: Core.Drive115Response<Api.VideoApi.Res.FilesVideo>) => void
    mocks.getFilesVideo.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStatus = resolve
    }))

    const controller = createSingleTranscodeController(makeTarget(), mocks.api)
    const initPromise = controller.init()
    controller.setMode('pay_push')
    const submitPromise = controller.submit()

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    resolveStatus(makeFilesVideo({ video_push_state: true }))
    await Promise.all([initPromise, submitPromise])

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.serverStatus).toBe('pushing')
    expect(controller.state.mode).toBe('vip_push')
    expect(controller.state.phase).toBe('ready')
    expect(controller.state.submitted).toBe(false)
  })

  it('awaits pending status check before submit and stops when server reports transcoded', async () => {
    const mocks = createMockApi()
    let resolveStatus!: (value: Core.Drive115Response<Api.VideoApi.Res.FilesVideo>) => void
    mocks.getFilesVideo.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStatus = resolve
    }))

    const controller = createSingleTranscodeController(makeTarget(), mocks.api)
    const initPromise = controller.init()
    controller.setMode('pay_push')
    const submitPromise = controller.submit()

    resolveStatus(makeFilesVideo({ file_status: 1 }))
    await Promise.all([initPromise, submitPromise])

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.serverStatus).toBe('transcoded')
    expect(controller.state.phase).toBe('ready')
    expect(controller.state.submitted).toBe(false)
  })

  it('reports insufficient maple coins and stays ready for retry or recharge', async () => {
    const mocks = createMockApi()
    mocks.accelerateTranscode.mockResolvedValueOnce({
      state: false,
      code: 101679,
      msg_code: INSUFFICIENT_COINS_CODE,
      msg: '枫币不足',
      message: '枫币不足',
    })
    const controller = createSingleTranscodeController(makeTarget(), mocks.api)

    await controller.init()
    controller.setMode('pay_push')
    await controller.submit()

    expect(controller.state.phase).toBe('ready')
    expect(controller.state.submitted).toBe(false)
    expect(controller.state.feedback).toEqual({
      kind: 'insufficient-coins',
      message: '枫币不足',
    })
  })

  it('ignores submit when target video is already pushing or transcoded', async () => {
    const mocks = createMockApi()
    const pushingController = createSingleTranscodeController(
      makeTarget({ alreadyPushing: true }),
      mocks.api,
    )
    await pushingController.init()
    await pushingController.submit()

    const transcodedController = createSingleTranscodeController(
      makeTarget({ alreadyTranscoded: true }),
      mocks.api,
    )
    await transcodedController.init()
    await transcodedController.submit()

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(pushingController.state.submitted).toBe(false)
    expect(transcodedController.state.submitted).toBe(false)
  })

  it('fails cleanly without network calls when pickcode is missing', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(makeTarget({ pickcode: '' }), mocks.api)

    await controller.init()
    await controller.submit()

    expect(mocks.getFilesVideo).not.toHaveBeenCalled()
    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.feedback).toEqual({
      kind: 'error',
      message: '缺少视频提取码，无法提交加速转码',
    })
  })

  it('fails cleanly if sha1 stays unavailable after status check', async () => {
    const mocks = createMockApi()
    mocks.getFilesVideo.mockResolvedValue(makeFilesVideo({ sha1: '' }))

    const controller = createSingleTranscodeController(makeTarget({ sha1: '' }), mocks.api)
    await controller.init()
    await controller.submit()

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.phase).toBe('ready')
    expect(controller.state.feedback).toEqual({
      kind: 'error',
      message: '未能获取视频校验信息（SHA1），请稍后重试',
    })
  })

  it('aborts in-flight requests on dispose without mutating state afterwards', async () => {
    const mocks = createMockApi()
    let resolveStatus!: (value: Core.Drive115Response<Api.VideoApi.Res.FilesVideo>) => void
    let statusSignal: AbortSignal | undefined
    mocks.getFilesVideo.mockImplementationOnce((_params, signal) => new Promise((resolve, reject) => {
      statusSignal = signal
      resolveStatus = resolve
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))

    const controller = createSingleTranscodeController(makeTarget(), mocks.api)
    const initPromise = controller.init()
    expect(statusSignal).toBeDefined()
    expect(statusSignal?.aborted).toBe(false)
    controller.dispose()
    expect(statusSignal?.aborted).toBe(true)
    resolveStatus(makeFilesVideo({ file_status: 1 }))
    await initPromise

    expect(controller.state.serverStatus).toBe('unknown')

    const submitMocks = createMockApi()
    submitMocks.getFilesVideo.mockResolvedValue(makeFilesVideo({ file_status: 0 }))
    let resolveSubmit!: (value: Core.Drive115Response<Api.VideoApi.Res.TranscodeSubmission>) => void
    let submitSignal: AbortSignal | undefined
    submitMocks.accelerateTranscode.mockImplementationOnce((_params, signal) => new Promise((resolve, reject) => {
      submitSignal = signal
      resolveSubmit = resolve
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))

    const submitController = createSingleTranscodeController(makeTarget(), submitMocks.api)
    await submitController.init()
    const submitPromise = submitController.submit()
    expect(submitSignal).toBeDefined()
    expect(submitSignal?.aborted).toBe(false)
    submitController.dispose()
    expect(submitSignal?.aborted).toBe(true)
    resolveSubmit(okSubmission())
    await submitPromise

    expect(submitController.state.submitted).toBe(false)
    expect(submitController.state.serverStatus).toBe('untranscoded')
  })
})
