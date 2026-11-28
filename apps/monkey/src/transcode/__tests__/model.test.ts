import type { Share } from '@115master/drive115'
import { Api } from '@115master/drive115'
import { afterEach, describe, expect, it } from 'vitest'
import { computed } from 'vue'
import {
  classifySubmissionResponse,
  clearTranscodePushed,
  isActivelyTranscoding,
  isSingleAcceleratableVideo,
  isTranscodedVideo,
  isTranscodePushed,
  isUntranscodedVideo,
  markTranscodePushed,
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

  it('guards single acceleratable videos', () => {
    expect(isSingleAcceleratableVideo(makeFile({ pc: 'pc-1' }))).toBe(true)
    expect(isSingleAcceleratableVideo(makeFile({ pc: '' }))).toBe(false)
    expect(isSingleAcceleratableVideo(makeFile({ iv: 0 }))).toBe(false)
    expect(isSingleAcceleratableVideo(makeFolder())).toBe(false)
  })
})
