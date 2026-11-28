import type { Share } from '@115master/drive115'
import { Api } from '@115master/drive115'
import { afterEach, describe, expect, it } from 'vitest'
import { computed } from 'vue'
import {
  chunkItems,
  classifySubmissionResponse,
  clearTranscodePushed,
  filterOtherDirectoryCandidates,
  formatSkippedSummary,
  getSameDirBatchIds,
  isActivelyTranscoding,
  isDecimalFileId,
  isSingleAcceleratableVideo,
  isTranscodedVideo,
  isTranscodePushed,
  isUntranscodedVideo,
  markTranscodePushed,
  planTranscodeBatch,
  TRANSCODE_BATCH_LIMIT,
  unmarkTranscodePushed,
} from '..'

const INSUFFICIENT_COINS_CODE = String(Api.VideoApi.CONSTANT.TRANSCODE_INSUFFICIENT_COINS_CODE)

function makeFile(overrides: Partial<Share.Entity.FileItem> = {}): Share.Entity.FileItem {
  return {
    fc: 1,
    fid: '1001',
    n: 'demo.mp4',
    ns: 'demo.mp4',
    m: 0,
    pc: 'pick1001',
    s: 1024,
    t: 1700000000,
    tu: 1700000000,
    play_long: 120,
    current_time: 0,
    sha: '0'.repeat(40),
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

function makeFolder(overrides: Partial<Share.Entity.FolderItem> = {}): Share.Entity.FolderItem {
  return {
    fc: 0,
    cid: '2001',
    n: 'folder',
    ns: 'folder',
    m: 0,
    pc: '',
    s: 0,
    t: 1700000000,
    tu: 1700000000,
    play_long: 0,
    current_time: 0,
    sha: '',
    iv: 0,
    ico: 'folder',
    pid: '0',
    is_top: 0,
    u: '',
    score: 0,
    ...overrides,
  }
}

afterEach(() => {
  clearTranscodePushed()
})

describe('transcode domain model', () => {
  it('validates decimal file IDs strictly', () => {
    expect(isDecimalFileId('1234567890123456789')).toBe(true)
    expect(isDecimalFileId('0')).toBe(true)
    expect(isDecimalFileId('')).toBe(false)
    expect(isDecimalFileId('123,456')).toBe(false)
    expect(isDecimalFileId('abc123')).toBe(false)
    expect(isDecimalFileId(' 123 ')).toBe(false)
  })

  it('distinguishes transcoded and untranscoded video items', () => {
    for (const vdi of [1, 2, 3, 4, 5, 100]) {
      const transcoded = makeFile({ vdi })
      expect(isTranscodedVideo(transcoded)).toBe(true)
      expect(isUntranscodedVideo(transcoded)).toBe(false)
    }

    const untranscoded = makeFile({ vdi: 0 })
    expect(isTranscodedVideo(untranscoded)).toBe(false)
    expect(isUntranscodedVideo(untranscoded)).toBe(true)

    const missingVdi = makeFile({ vdi: undefined })
    expect(isTranscodedVideo(missingVdi)).toBe(false)
    expect(isUntranscodedVideo(missingVdi)).toBe(true)

    expect(isUntranscodedVideo(makeFile({ pc: '' }))).toBe(false)
    expect(isUntranscodedVideo(makeFile({ iv: 0 }))).toBe(false)
    expect(isUntranscodedVideo(makeFolder())).toBe(false)
  })

  it('chunks items by the 115 batch limit', () => {
    expect(chunkItems([])).toEqual([])
    const exact = Array.from({ length: TRANSCODE_BATCH_LIMIT }, (_, index) => index)
    expect(chunkItems(exact)).toHaveLength(1)
    expect(chunkItems(exact)[0]).toHaveLength(TRANSCODE_BATCH_LIMIT)

    const overflow = Array.from({ length: TRANSCODE_BATCH_LIMIT + 3 }, (_, index) => index)
    const chunks = chunkItems(overflow)
    expect(chunks.map(chunk => chunk.length)).toEqual([TRANSCODE_BATCH_LIMIT, 3])
  })

  it('plans a batch by deduping, classifying skipped items, and auto-chunking', () => {
    const validVideos = Array.from({ length: TRANSCODE_BATCH_LIMIT + 2 }, (_, index) =>
      makeFile({ fid: String(1000 + index), pc: `pick-${index}`, n: `v-${index}.mp4`, vdi: 0 }))

    const items: Share.Entity.FilesItem[] = [
      makeFolder(),
      makeFile({ fid: '200', pc: 'doc', iv: 0, ico: 'txt', n: 'readme.txt' }),
      makeFile({ fid: '201', pc: 'hd', vdi: 4, n: 'done.mp4' }),
      makeFile({ fid: '202', pc: 'pushing-pc', vdi: 0, n: 'pushing.mp4' }),
      makeFile({ fid: 'not-a-number', pc: 'bad-id', vdi: 0, n: 'bad-id.mp4' }),
      makeFile({ fid: '203', pc: '', vdi: 0, n: 'no-pc.mp4' }),
      validVideos[0]!,
      ...validVideos,
    ]

    const plan = planTranscodeBatch(items, target => target.fileId === '202' || target.pickcode === 'pushing-pc')

    expect(plan.eligible).toHaveLength(TRANSCODE_BATCH_LIMIT + 2)
    expect(plan.chunks.map(chunk => chunk.length)).toEqual([TRANSCODE_BATCH_LIMIT, 2])
    expect(plan.skipped).toEqual({
      nonVideo: 2,
      transcoded: 1,
      pushing: 1,
      invalid: 2,
    })
    expect(formatSkippedSummary(plan.skipped)).toBe('1 个已转码、1 个加速中、2 个非视频、2 个不可提交')
    expect(formatSkippedSummary({ transcoded: 0, pushing: 0, nonVideo: 0, invalid: 0 })).toBe('')
  })

  it('classifies submission outcomes including insufficient maple coins', () => {
    expect(classifySubmissionResponse({ state: true, code: 0, message: '' })).toEqual({ kind: 'ok' })
    expect(classifySubmissionResponse({ state: false, code: 0, message: '', msg_code: INSUFFICIENT_COINS_CODE, msg: '枫币不足' })).toEqual({
      kind: 'insufficient-coins',
      message: '枫币不足',
    })
    expect(classifySubmissionResponse({ state: false, code: 101679, message: '', msg_code: '' })).toEqual({
      kind: 'insufficient-coins',
      message: '枫币余额不足，请充值后重试',
    })
    expect(classifySubmissionResponse({ state: false, code: 1, message: '', msg: '需年费 VIP' })).toEqual({
      kind: 'rejected',
      message: '需年费 VIP',
    })
    expect(classifySubmissionResponse({ state: false, code: 1, message: '' })).toEqual({
      kind: 'rejected',
      message: '提交加速转码失败，请稍后重试',
    })
  })

  it('filters same-directory candidates while adjusting total count accurately', () => {
    expect(filterOtherDirectoryCandidates(['100', '101', '102', '101', 'bad'], 61, '100')).toEqual({
      totalCount: 60,
      fileIds: ['101', '102'],
    })
    expect(filterOtherDirectoryCandidates(['100'], 1, '100')).toEqual({
      totalCount: 0,
      fileIds: [],
    })
    expect(filterOtherDirectoryCandidates(['101', '102'], 0, '100')).toEqual({
      totalCount: 2,
      fileIds: ['101', '102'],
    })
    expect(filterOtherDirectoryCandidates(undefined, 10, '100')).toEqual({
      totalCount: 0,
      fileIds: [],
    })
  })

  it('tracks pushed transcode targets reactively across fileId and pickcode', () => {
    const byId = computed(() => isTranscodePushed({ fileId: '501' }))
    const byPickcode = computed(() => isTranscodePushed({ pickcode: 'pc-501' }))

    expect(byId.value).toBe(false)
    expect(byPickcode.value).toBe(false)

    markTranscodePushed([{ fileId: '501', pickcode: 'pc-501' }])
    expect(byId.value).toBe(true)
    expect(byPickcode.value).toBe(true)

    clearTranscodePushed()
    expect(byId.value).toBe(false)
    expect(byPickcode.value).toBe(false)
  })

  it('stops reporting active transcoding once item becomes transcoded or is unmarked', () => {
    const untranscoded = makeFile({ fid: '601', pc: 'pc-601', vdi: 0 })
    const transcoded = makeFile({ fid: '601', pc: 'pc-601', vdi: 4 })

    markTranscodePushed([{ fileId: '601', pickcode: 'pc-601' }])
    expect(isActivelyTranscoding(untranscoded)).toBe(true)
    expect(isActivelyTranscoding(transcoded)).toBe(false)

    unmarkTranscodePushed([{ fileId: '601', pickcode: 'pc-601' }])
    expect(isActivelyTranscoding(untranscoded)).toBe(false)
  })

  it('guards single acceleratable videos and same-dir candidate extraction', () => {
    expect(isSingleAcceleratableVideo(makeFile({ pc: 'pc-1' }))).toBe(true)
    expect(isSingleAcceleratableVideo(makeFile({ pc: '' }))).toBe(false)
    expect(isSingleAcceleratableVideo(makeFile({ iv: 0 }))).toBe(false)
    expect(isSingleAcceleratableVideo(makeFolder())).toBe(false)

    expect(getSameDirBatchIds({ kind: 'ready', totalCount: 2, fileIds: ['101', '102'] }, true)).toEqual(['101', '102'])
    expect(getSameDirBatchIds({ kind: 'ready', totalCount: 2, fileIds: ['101', '102'] }, false)).toEqual([])
    expect(getSameDirBatchIds({ kind: 'loading' }, true)).toEqual([])
  })
})
