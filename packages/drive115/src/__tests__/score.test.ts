import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { FileApiClient } from '../clients/file/client.ts'
import { SCORE_FILES_BATCH_SIZE } from '../clients/file/req.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115Error, Drive115ErrorCode } from '../core/error.ts'

function jsonResponse(data: unknown): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(data)))
}

function okScoreResponse(errno = ''): Promise<Response> {
  return jsonResponse({ state: true, error: '', errno })
}

function sequentialIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => String(index + 1))
}

function createClient(post = vi.fn()) {
  const fetchRequest: IRequest = { get: vi.fn(), post, request: vi.fn() }
  const onError = vi.fn()
  return {
    client: new FileApiClient({
      fetchRequest,
      proApiRequest: fetchRequest,
      crypto115: new Crypto115(),
      onError,
    }),
    post,
    onError,
  }
}

describe('scoreFiles', () => {
  it('sets score to 4 without attaching signal when omitted', async () => {
    const { client, post } = createClient(vi.fn(() => okScoreResponse()))

    const res = await client.scoreFiles({
      file_id: '201',
      score: 4,
    })

    expect(res.state).toBe(true)
    expect(res.code).toBe(0)
    expect(res.message).toBe('')
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][0]).toBe('https://webapi.115.com/files/score')
    expect(post.mock.calls[0][1]).toEqual({
      data: {
        file_id: '201',
        score: 4,
      },
    })
    expect('signal' in post.mock.calls[0][1]).toBe(false)
  })

  it('clears score with score=0', async () => {
    const { client, post } = createClient(vi.fn(() => okScoreResponse()))

    const res = await client.scoreFiles({
      file_id: '201',
      score: 0,
    })

    expect(res.state).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][1]).toEqual({
      data: {
        file_id: '201',
        score: 0,
      },
    })
  })

  it('handles state=false', async () => {
    const { client } = createClient(
      vi.fn(() => jsonResponse({
        state: false,
        error: '设置失败',
      })),
    )

    const res = await client.scoreFiles({
      file_id: '201',
      score: 5,
    })

    expect(res.state).toBe(false)
    expect(res.code).toBe(0)
    expect(res.message).toBe('设置失败')
  })

  it.each([
    { label: 'comma-separated string', input: ' id1 , id2 , , id3 ' },
    { label: 'string array with embedded commas and blanks', input: [' id1 ', 'id2, id3', '  ', ''] as const },
  ])('normalizes batch IDs from $label', async ({ input }) => {
    const { client, post } = createClient(vi.fn(() => okScoreResponse()))

    const res = await client.scoreFiles({
      file_id: input,
      score: 3,
    })

    expect(res.state).toBe(true)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][1]).toEqual({
      data: {
        file_id: 'id1,id2,id3',
        score: 3,
      },
    })
  })

  it('splits batches larger than 1000 IDs sequentially and returns the last response', async () => {
    const ids = sequentialIds(SCORE_FILES_BATCH_SIZE + 2)
    const post = vi.fn()
      .mockImplementationOnce(() => okScoreResponse('batch-1'))
      .mockImplementationOnce(() => okScoreResponse('batch-2'))
    const { client } = createClient(post)

    const res = await client.scoreFiles({ file_id: ids, score: 5 })

    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[0][1]).toEqual({
      data: {
        file_id: ids.slice(0, SCORE_FILES_BATCH_SIZE).join(','),
        score: 5,
      },
    })
    expect(post.mock.calls[1][1]).toEqual({
      data: {
        file_id: ids.slice(SCORE_FILES_BATCH_SIZE).join(','),
        score: 5,
      },
    })
    expect(res.state).toBe(true)
    expect(res.errno).toBe('batch-2')
  })

  it('short-circuits remaining batches when an earlier batch returns state=false', async () => {
    const ids = sequentialIds(SCORE_FILES_BATCH_SIZE + 2)
    const post = vi.fn()
      .mockImplementationOnce(() => jsonResponse({ state: false, error: '部分失败', errno: '100' }))
      .mockImplementationOnce(() => okScoreResponse())
    const { client } = createClient(post)

    const res = await client.scoreFiles({ file_id: ids, score: 2 })

    expect(post).toHaveBeenCalledTimes(1)
    expect(res.state).toBe(false)
    expect(res.message).toBe('部分失败')
    expect(res.errno).toBe('100')
  })

  it('forwards AbortSignal and stops before subsequent batches once aborted', async () => {
    const ids = sequentialIds(SCORE_FILES_BATCH_SIZE + 2)
    const controller = new AbortController()
    const reason = new DOMException('cancelled', 'AbortError')
    const post = vi.fn().mockImplementationOnce(() => {
      controller.abort(reason)
      return okScoreResponse()
    })
    const { client } = createClient(post)

    await expect(client.scoreFiles({ file_id: ids, score: 4 }, controller.signal)).rejects.toBe(reason)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0][1]).toEqual({
      data: {
        file_id: ids.slice(0, SCORE_FILES_BATCH_SIZE).join(','),
        score: 4,
      },
      signal: controller.signal,
    })
  })

  it('does not send any request when AbortSignal is already aborted', async () => {
    const controller = new AbortController()
    const reason = new DOMException('already aborted', 'AbortError')
    controller.abort(reason)
    const { client, post } = createClient()

    await expect(client.scoreFiles({ file_id: '201', score: 1 }, controller.signal)).rejects.toBe(reason)
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'empty string', fileId: '' },
    { label: 'blank commas', fileId: ' , , ' },
    { label: 'empty array', fileId: [] as string[] },
  ])('throws Drive115Error and notifies onError for $label without sending requests', async ({ fileId }) => {
    const { client, post, onError } = createClient()

    const error = await client.scoreFiles({ file_id: fileId, score: 3 }).catch(e => e)

    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.Unknown)
    expect(post).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
  })

  it('routes session expiration through the common error pipeline', async () => {
    const { client, onError } = createClient(
      vi.fn().mockImplementation(() => jsonResponse({
        state: false,
        errNo: Drive115ErrorCode.SessionExpired,
      })),
    )

    const error = await client.scoreFiles({ file_id: '201', score: 4 }).catch(e => e)

    expect(error).toBeInstanceOf(Drive115Error)
    expect(error.code).toBe(Drive115ErrorCode.SessionExpired)
    expect(onError).toHaveBeenCalledOnce()
  })
})
