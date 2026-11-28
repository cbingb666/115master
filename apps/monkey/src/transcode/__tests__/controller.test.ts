import type { Core, Share } from '@115master/drive115'
import type { TranscodeApi, TranscodeSingleTarget } from '..'
import { Api } from '@115master/drive115'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearTranscodePushed,
  createBatchTranscodeController,
  createSingleTranscodeController,
  isTranscodePushed,
  TRANSCODE_BATCH_LIMIT,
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
    file_size: '1024',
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
  const batchAccelerateTranscode = vi.fn<TranscodeApi['batchAccelerateTranscode']>(async () => okSubmission())
  const getTranscodeCandidates = vi.fn<TranscodeApi['getTranscodeCandidates']>(async () => ({
    state: true,
    code: 0,
    message: '',
    count: 3,
    data: ['1001', '1002', '1003'],
  }))
  const getFilesVideo = vi.fn<TranscodeApi['getFilesVideo']>(async () => makeFilesVideo())

  return {
    api: {
      accelerateTranscode,
      batchAccelerateTranscode,
      getTranscodeCandidates,
      getFilesVideo,
    } satisfies TranscodeApi,
    accelerateTranscode,
    batchAccelerateTranscode,
    getTranscodeCandidates,
    getFilesVideo,
  }
}

afterEach(() => {
  clearTranscodePushed()
  vi.restoreAllMocks()
})

describe('createSingleTranscodeController', () => {
  it('loads same-directory candidates and submits single + same-directory VIP batch together', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(makeTarget(), mocks.api)

    await controller.init()

    expect(controller.state.serverStatus).toBe('untranscoded')
    expect(controller.state.candidates).toEqual({
      kind: 'ready',
      totalCount: 2,
      fileIds: ['1002', '1003'],
    })

    await controller.submit()

    expect(mocks.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'vip_push', pickcode: 'pick-1001', sha1: 'a'.repeat(40) },
      expect.any(AbortSignal),
    )
    expect(mocks.batchAccelerateTranscode).toHaveBeenCalledWith(
      { file_ids: ['1002', '1003'] },
      expect.any(AbortSignal),
    )
    expect(controller.state.phase).toBe('done')
    expect(controller.state.singlePushed).toBe(true)
    expect(controller.state.submittedCount).toBe(3)
    expect(isTranscodePushed({ fileId: '1001', pickcode: 'pick-1001' })).toBe(true)
    expect(isTranscodePushed({ fileId: '1002' })).toBe(true)
    expect(isTranscodePushed({ fileId: '1003' })).toBe(true)
  })

  it('submits single video only when pay_push mode is selected', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(makeTarget(), mocks.api)

    await controller.init()
    controller.setMode('pay_push')
    await controller.submit()

    expect(mocks.accelerateTranscode).toHaveBeenCalledWith(
      { op: 'pay_push', pickcode: 'pick-1001', sha1: 'a'.repeat(40) },
      expect.any(AbortSignal),
    )
    expect(mocks.batchAccelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.submittedCount).toBe(1)
  })

  it('awaits pending status check before pay_push and aborts when server reports transcoded or pushing', async () => {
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
    expect(mocks.batchAccelerateTranscode).not.toHaveBeenCalled()
    expect(controller.state.serverStatus).toBe('pushing')
    expect(controller.state.mode).toBe('vip_push')
    expect(controller.state.phase).toBe('ready')
    expect(controller.state.submittedCount).toBe(0)
  })

  it('aborts pay_push when pending status check reveals video is already transcoded', async () => {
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
  })

  it('re-filters same-directory candidates when fileId is backfilled by getFilesVideo after candidates resolve', async () => {
    const mocks = createMockApi()
    let resolveStatus!: (value: Core.Drive115Response<Api.VideoApi.Res.FilesVideo>) => void
    mocks.getFilesVideo.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStatus = resolve
    }))

    const controller = createSingleTranscodeController(makeTarget({ fileId: '' }), mocks.api)
    const initPromise = controller.init()
    await vi.waitFor(() => {
      expect(controller.state.candidates).toEqual({
        kind: 'ready',
        totalCount: 3,
        fileIds: ['1001', '1002', '1003'],
      })
    })

    resolveStatus(makeFilesVideo({ file_id: '1001' }))
    await initPromise

    expect(controller.state.candidates).toEqual({
      kind: 'ready',
      totalCount: 2,
      fileIds: ['1002', '1003'],
    })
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
    expect(controller.state.singlePushed).toBe(false)
    expect(controller.state.feedback).toEqual({
      kind: 'insufficient-coins',
      message: '枫币不足',
    })
  })

  it('keeps singlePushed true and sets partial-batch-error when same-directory batch fails', async () => {
    const mocks = createMockApi()
    mocks.batchAccelerateTranscode.mockResolvedValueOnce({
      state: false,
      code: 1,
      message: '批量加速仅限年费 VIP',
    })
    const controller = createSingleTranscodeController(makeTarget(), mocks.api)

    await controller.init()
    await controller.submit()

    expect(controller.state.phase).toBe('done')
    expect(controller.state.singlePushed).toBe(true)
    expect(controller.state.submittedCount).toBe(1)
    expect(controller.state.feedback?.kind).toBe('partial-batch-error')
    expect(controller.state.feedback?.message).toContain('批量加速仅限年费 VIP')
  })

  it('submits only same-directory candidates when target video is already pushing', async () => {
    const mocks = createMockApi()
    const controller = createSingleTranscodeController(
      makeTarget({ alreadyPushing: true }),
      mocks.api,
    )

    await controller.init()
    await controller.submit()

    expect(mocks.accelerateTranscode).not.toHaveBeenCalled()
    expect(mocks.batchAccelerateTranscode).toHaveBeenCalledWith(
      { file_ids: ['1002', '1003'] },
      expect.any(AbortSignal),
    )
    expect(controller.state.phase).toBe('done')
    expect(controller.state.submittedCount).toBe(2)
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

  it('fetches missing sha1 during init or submit, and fails cleanly if sha1 stays unavailable', async () => {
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
    let resolveCandidates!: (value: Core.Drive115Response<Api.VideoApi.Res.TranscodeCandidates>) => void
    mocks.getTranscodeCandidates.mockImplementationOnce((_params, signal) => new Promise((resolve, reject) => {
      resolveCandidates = resolve
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    }))

    const controller = createSingleTranscodeController(makeTarget(), mocks.api)
    const initPromise = controller.init()
    controller.dispose()
    resolveCandidates({ state: true, code: 0, message: '', count: 2, data: ['1001', '1002'] })
    await initPromise

    expect(controller.state.candidates.kind).toBe('loading')
  })
})

describe('createBatchTranscodeController', () => {
  it('submits chunks sequentially, stops on failure, and retries only remaining chunks', async () => {
    const mocks = createMockApi()
    const files = Array.from({ length: TRANSCODE_BATCH_LIMIT + 3 }, (_, index) => makeFile(String(2000 + index)))

    mocks.batchAccelerateTranscode
      .mockResolvedValueOnce(okSubmission())
      .mockResolvedValueOnce({ state: false, code: 403, message: '请求过于频繁' })
      .mockResolvedValueOnce(okSubmission())

    const controller = createBatchTranscodeController(files, mocks.api)
    await controller.submit()

    expect(controller.state.phase).toBe('partial-error')
    expect(controller.state.completedItems).toBe(TRANSCODE_BATCH_LIMIT)
    expect(controller.state.failedItems).toBe(3)
    expect(controller.state.chunkStates).toEqual([
      { kind: 'succeeded' },
      { kind: 'failed', message: '请求过于频繁' },
    ])
    expect(isTranscodePushed({ fileId: '2000', pickcode: 'pick-2000' })).toBe(true)
    expect(isTranscodePushed({ fileId: String(2000 + TRANSCODE_BATCH_LIMIT) })).toBe(false)

    await controller.retryFailed()

    expect(mocks.batchAccelerateTranscode).toHaveBeenCalledTimes(3)
    expect(mocks.batchAccelerateTranscode).toHaveBeenLastCalledWith(
      { file_ids: ['2050', '2051', '2052'] },
      expect.any(AbortSignal),
    )
    expect(controller.state.phase).toBe('done')
    expect(controller.state.completedItems).toBe(TRANSCODE_BATCH_LIMIT + 3)
    expect(controller.state.failedItems).toBe(0)
    expect(controller.state.submittedCount).toBe(TRANSCODE_BATCH_LIMIT + 3)
    expect(isTranscodePushed({ fileId: '2052', pickcode: 'pick-2052' })).toBe(true)
  })
})
