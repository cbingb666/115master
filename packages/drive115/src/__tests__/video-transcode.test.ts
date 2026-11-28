import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { Api, Core, Crypto115, Drive115 } from '../index.ts'

const firstId = '9876543210987654321'
const secondId = '9876543210987654322'
const pickcode = 'example'
const sha1 = '0123456789abcdef0123456789abcdef01234567'
const { TRANSCODE_BATCH_LIMIT } = Api.VideoApi.CONSTANT
const signal = new AbortController().signal

function setup(payload: unknown) {
  const post = vi.fn().mockResolvedValue(Response.json(payload))
  const request: IRequest = { get: vi.fn(), post, request: vi.fn() }
  const drive = new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  return { video: drive.video, post }
}

describe('video transcode acceleration', () => {
  it.each<'vip_push' | 'pay_push'>(['vip_push', 'pay_push'])('posts single acceleration with op=%s', async (op) => {
    const { video, post } = setup({ state: true })
    const data = { op, pickcode, sha1 }

    await expect(video.accelerateTranscode(data, signal)).resolves.toMatchObject({ state: true })
    expect(post).toHaveBeenCalledWith('https://115.com/?ct=play&ac=push', { data, signal })
  })

  it('preserves the submission rejection and normalizes msg and msg_code', async () => {
    const { video } = setup({ state: 0, msg: '枫币不足', msg_code: '101679' })
    await expect(video.accelerateTranscode({ op: 'pay_push', pickcode, sha1 })).resolves.toMatchObject({
      state: false,
      code: 101679,
      message: '枫币不足',
      msg_code: '101679',
      msg: '枫币不足',
    })
  })

  it('uses the official ctl parameter and sends decimal IDs as a comma-separated string', async () => {
    const { video, post } = setup({ state: false, message: '提交失败' })

    await expect(video.batchAccelerateTranscode({ file_ids: [firstId, secondId] }, signal))
      .resolves
      .toMatchObject({ state: false, message: '提交失败' })
    expect(post).toHaveBeenCalledWith('https://115.com/?ctl=play&ac=batch_push', {
      data: { file_ids: `${firstId},${secondId}` },
      signal,
    })
  })

  it.each([
    { file_ids: [] },
    { file_ids: [`${firstId},${secondId}`] },
    { file_ids: Array.from({ length: TRANSCODE_BATCH_LIMIT + 1 }, (_, index) => String(index + 1)) },
  ])('rejects an invalid batch before posting', async (params) => {
    const { video, post } = setup({ state: true })
    await expect(video.batchAccelerateTranscode(params)).rejects.toMatchObject({ code: Core.Drive115ErrorCode.Unknown })
    expect(post).not.toHaveBeenCalled()
  })
})

describe('video transcode candidates', () => {
  it('posts pick_code and accepts numeric success without changing file IDs', async () => {
    const { video, post } = setup({ state: 1, count: 61, data: [firstId, secondId] })

    await expect(video.getTranscodeCandidates({ pick_code: pickcode }, signal)).resolves.toMatchObject({
      state: true,
      count: 61,
      data: [firstId, secondId],
    })
    expect(post).toHaveBeenCalledWith('https://webapi.115.com/files/is_transcoded', {
      data: { pick_code: pickcode },
      signal,
    })
  })

  it.each([{}, { data: null }, { data: [] }])('accepts empty candidates with %j', async (fields) => {
    const { video } = setup({ state: 1, count: 0, ...fields })
    await expect(video.getTranscodeCandidates({ pick_code: pickcode })).resolves.toMatchObject({ state: true, count: 0, ...fields })
  })

  it('normalizes an empty string to an empty candidate list', async () => {
    const { video } = setup({ state: 1, message: '', code: 0, count: 0, data: '' })
    await expect(video.getTranscodeCandidates({ pick_code: pickcode })).resolves.toMatchObject({ state: true, count: 0, data: [] })
  })

  it('passes failure responses through without requiring candidate data', async () => {
    const { video } = setup({ state: false, error: '查询失败', data: '' })
    await expect(video.getTranscodeCandidates({ pick_code: pickcode })).resolves.toMatchObject({ state: false, message: '查询失败' })
  })

  it('rejects malformed candidate identifiers', async () => {
    const { video } = setup({ state: 1, count: 1, data: [Number(firstId)] })
    await expect(video.getTranscodeCandidates({ pick_code: pickcode })).rejects.toMatchObject({ code: Core.Drive115ErrorCode.DecodeError })
  })
})

describe('classifyTranscodeSubmission', () => {
  it('classifies ok, insufficient maple coins, and generic rejection', () => {
    const { classifyTranscodeSubmission } = Api.VideoApi
    const { TRANSCODE_INSUFFICIENT_COINS_CODE } = Api.VideoApi.CONSTANT

    expect(classifyTranscodeSubmission({ state: true, code: 0, message: '' })).toEqual({ kind: 'ok' })
    expect(classifyTranscodeSubmission({
      state: false,
      code: 0,
      message: '',
      msg_code: String(TRANSCODE_INSUFFICIENT_COINS_CODE),
      msg: '枫币不足',
    })).toEqual({
      kind: 'insufficient-coins',
      message: '枫币不足',
    })
    expect(classifyTranscodeSubmission({
      state: false,
      msg_code: '',
      code: TRANSCODE_INSUFFICIENT_COINS_CODE,
      message: '',
    })).toEqual({
      kind: 'insufficient-coins',
      message: '枫币余额不足，请充值后重试',
    })
    expect(classifyTranscodeSubmission({
      state: false,
      msg_code: 0,
      code: TRANSCODE_INSUFFICIENT_COINS_CODE,
      message: '',
    })).toEqual({
      kind: 'insufficient-coins',
      message: '枫币余额不足，请充值后重试',
    })
    expect(classifyTranscodeSubmission({ state: false, code: 1, message: '', msg: '需年费 VIP' })).toEqual({
      kind: 'rejected',
      message: '需年费 VIP',
    })
    expect(classifyTranscodeSubmission({ state: false, code: 1, message: '' })).toEqual({
      kind: 'rejected',
      message: '提交加速转码失败，请稍后重试',
    })
  })
})
