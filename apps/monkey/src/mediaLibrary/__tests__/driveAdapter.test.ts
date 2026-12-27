// @vitest-environment jsdom
import type { Drive115 } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyDrive115Error, createDrive115FileSource, DRIVE115_PAGE_LIMIT, extractDrive115Ext, filesItemToSourceEntryInput } from '../driveAdapter'

afterEach(() => {
  vi.useRealTimers()
})

describe('drive115 adapter rate-limit classification, pacing & ancestor dedupe', () => {
  it('classifies Drive115Error(RateLimited 590075, statusCode 429/405) with clamped retryAfterMs and CaptchaRequired (911) as non-retryable', () => {
    const rateLimited = new Core.Drive115Error(
      '请求过于频繁',
      Core.Drive115ErrorCode.RateLimited,
      { statusCode: 429, retryAfterMs: 12_000, retryable: true },
    )
    const classified429 = classifyDrive115Error(rateLimited)
    expect(classified429.kind).toBe('rate_limit')
    expect(classified429.message).toBe('网盘请求过于频繁，请稍后重试。')
    expect(classified429.rateLimited).toBe(true)
    expect(classified429.retryable).toBe(true)
    expect(classified429.retryAfterMs).toBe(12_000)

    const short429 = classifyDrive115Error(new Core.Drive115Error(
      '限流',
      Core.Drive115ErrorCode.RateLimited,
      { statusCode: 429, retryAfterMs: 500, retryable: true },
    ))
    expect(short429.retryAfterMs).toBe(5_000)

    const long405 = classifyDrive115Error(new Core.Drive115Error(
      'WAF 拦截',
      Core.Drive115ErrorCode.RateLimited,
      { statusCode: 405, retryAfterMs: 3_600_000, retryable: true },
    ))
    expect(long405.rateLimited).toBe(true)
    expect(long405.retryAfterMs).toBe(5 * 60_000)

    const captcha911 = classifyDrive115Error(new Core.Drive115Error(
      '请通过人机验证',
      Core.Drive115ErrorCode.CaptchaRequired,
    ))
    expect(captcha911.kind).toBe('captcha')
    expect(captcha911.message).toBe('请通过人机验证')
    expect(captcha911.captchaRequired).toBe(true)
    expect(captcha911.retryable).toBe(false)
    expect(captcha911.code).toBe(Core.Drive115ErrorCode.CaptchaRequired)

    const auth = classifyDrive115Error({ action: 'relogin', message: '会话过期' })
    expect(auth.kind).toBe('auth')
    expect(auth.message).toBe('登录状态已失效，请重新登录后重试。')
  })

  it('stops retrying immediately on 911 captcha error and paces multi-page listEntries requests', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const getFiles = vi.fn()
      .mockRejectedValueOnce(new Core.Drive115Error('请完成人机验证', Core.Drive115ErrorCode.CaptchaRequired))
    const drive = { file: { getFiles } } as unknown as Drive115
    const source = createDrive115FileSource(drive, 'u1')

    await expect(source.listEntries({
      rootNativeId: '0',
      recursive: true,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ captchaRequired: true, retryable: false })
    expect(getFiles).toHaveBeenCalledTimes(1)

    const timestamps: number[] = []
    getFiles.mockReset().mockImplementation(async ({ offset }: { offset: number }) => {
      timestamps.push(Date.now())
      if (offset === 0) {
        return {
          state: true,
          count: 2,
          data: [{ fid: '1', cid: '0', fc: 1, iv: 1, n: 'A.mkv', s: 100, t: '1700000000' }],
        }
      }
      return {
        state: true,
        count: 2,
        data: [{ fid: '2', cid: '0', fc: 1, iv: 1, n: 'B.mkv', s: 100, t: '1700000000' }],
      }
    })

    const pagedSource = createDrive115FileSource(drive, 'u2')
    const page1 = await pagedSource.listEntries({
      rootNativeId: '0',
      recursive: true,
      pageSize: 1,
      kinds: ['video'],
      signal: new AbortController().signal,
    })
    expect(page1.nextCursor).toBe('video:1')

    const page2Promise = pagedSource.listEntries({
      rootNativeId: '0',
      recursive: true,
      pageSize: 1,
      kinds: ['video'],
      cursor: page1.nextCursor,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(199)
    expect(timestamps).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await page2Promise
    expect(timestamps).toHaveLength(2)
    expect(timestamps[1]! - timestamps[0]!).toBeGreaterThanOrEqual(200)
  })

  it('serializes concurrent scope pacing so parallel discovery requests never start together', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const timestamps: number[] = []
    const getFiles = vi.fn(async () => {
      timestamps.push(Date.now())
      return { state: true, count: 0, data: [] }
    })
    const drive = { file: { getFiles } } as unknown as Drive115
    const source = createDrive115FileSource(drive, 'u3')

    const first = source.listEntries({
      rootNativeId: 'scope-a',
      recursive: true,
      kinds: ['video'],
      signal: new AbortController().signal,
    })
    const second = source.listEntries({
      rootNativeId: 'scope-b',
      recursive: true,
      kinds: ['video'],
      signal: new AbortController().signal,
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(timestamps).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(199)
    expect(timestamps).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await Promise.all([first, second])
    expect(timestamps).toHaveLength(2)
    expect(timestamps[1]! - timestamps[0]!).toBeGreaterThanOrEqual(200)
  })

  it('deduplicates concurrent in-flight getAncestorNames calls for the same directory', async () => {
    let resolveInfo!: (value: unknown) => void
    const getFileInfo = vi.fn(() => new Promise((resolve) => {
      resolveInfo = resolve
    }))
    const drive = { file: { getFileInfo } } as unknown as Drive115
    const source = createDrive115FileSource(drive, 'u1')

    const p1 = source.getAncestorNames!('dir_42', new AbortController().signal)
    const p2 = source.getAncestorNames!('dir_42', new AbortController().signal)
    const p3 = source.getAncestorNames!('dir_42', new AbortController().signal)

    expect(getFileInfo).toHaveBeenCalledTimes(1)

    resolveInfo({
      state: true,
      data: {
        file_id: 'dir_42',
        file_name: 'Season 1',
        file_category: 0,
        availability_state: 0,
        paths: [{ file_id: '10', file_name: 'Breaking Bad' }],
      },
    })

    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1).toEqual(['Season 1', 'Breaking Bad'])
    expect(r2).toEqual(['Season 1', 'Breaking Bad'])
    expect(r3).toEqual(['Season 1', 'Breaking Bad'])
    expect(getFileInfo).toHaveBeenCalledTimes(1)
  })

  it('persists the starred flag from files items and extracts it from indexed entries', () => {
    const item = { fc: 1, fid: '1', cid: '10', n: '示例.mkv', iv: 1, pc: 'pc-1', m: 1 }
    const input = filesItemToSourceEntryInput(item as never)
    expect(input.ext).toMatchObject({ pickCode: 'pc-1', starred: true })
    expect(extractDrive115Ext({ ext: input.ext })).toMatchObject({ starred: true })
    const unstarred = filesItemToSourceEntryInput({ ...item, m: 0 } as never)
    expect(extractDrive115Ext({ ext: unstarred.ext }).starred).toBe(false)
  })

  it('按收藏时间归并置顶视频与普通视频，跨页串行并沿用列表节流', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const getFiles = vi.fn(async ({ offset }: { offset: number }) => ({
      state: true,
      order: 'star_time',
      is_asc: 0,
      count: DRIVE115_PAGE_LIMIT + 1,
      data: offset === 0
        ? Array.from({ length: DRIVE115_PAGE_LIMIT }, (_, i) => ({ fc: 1, fid: String(i), is_top: 1, star_time: DRIVE115_PAGE_LIMIT - i }))
        : [{ fc: 1, fid: 'latest', star_time: '2000' }],
    }))
    const source = createDrive115FileSource({ file: { getFiles } } as unknown as Drive115, 'mock')
    const result = source.getFavoriteVideoUids(new AbortController().signal)
    await vi.advanceTimersByTimeAsync(999)
    expect(getFiles).toHaveBeenCalledTimes(1)
    expect(getFiles.mock.calls[0]![0]).toMatchObject({ star: 1, type: 4, asc: 0, fc_mix: 1, cid: '0', offset: 0 })
    expect(getFiles.mock.calls[0]![0]).not.toHaveProperty('o')
    await vi.advanceTimersByTimeAsync(1)
    expect((await result).slice(0, 2)).toEqual([`${source.sourceId}::latest`, `${source.sourceId}::0`])
    expect(getFiles).toHaveBeenCalledTimes(2)
  })

  it('列表遇到归一化的限流业务码时停止，不在后台自动重试', async () => {
    vi.useFakeTimers()
    const getFiles = vi.fn().mockResolvedValue({ state: false, code: 770004 })
    const source = createDrive115FileSource({ file: { getFiles } } as unknown as Drive115, 'mock')
    const stopped = expect(source.listEntries({
      rootNativeId: '0',
      recursive: true,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ rateLimited: true })
    await vi.runAllTimersAsync()
    await stopped
    expect(getFiles).toHaveBeenCalledOnce()
  })

  it('收藏为空时返回空列表，遇到限流停止读取', async () => {
    const getFiles = vi.fn()
      .mockResolvedValueOnce({ state: true, count: 0, order: 'star_time', is_asc: 0, data: [] })
      .mockResolvedValueOnce({ state: false, errNo: 590075 })
    const source = createDrive115FileSource({ file: { getFiles } } as unknown as Drive115, 'mock')
    const signal = new AbortController().signal
    vi.useFakeTimers()
    await expect(source.getFavoriteVideoUids(signal)).resolves.toEqual([])
    const stopped = expect(source.getFavoriteVideoUids(signal)).rejects.toMatchObject({ rateLimited: true })
    await vi.advanceTimersByTimeAsync(1000)
    await stopped
    expect(getFiles).toHaveBeenCalledTimes(2)
  })

  it('loads tags and favorite state from later folder pages without bypassing pacing', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const getFiles = vi.fn(async ({ offset }: { offset: number }) => ({
      state: true,
      count: DRIVE115_PAGE_LIMIT + 1,
      data: offset === 0
        ? Array.from({ length: DRIVE115_PAGE_LIMIT }, (_, i) => ({ fc: 1, fid: String(i), m: 0 }))
        : [{ fc: 1, fid: 'last', m: 1, fl: [{ id: 'rare', name: '收藏片', color: '' }] }],
    }))
    const source = createDrive115FileSource({ file: { getFiles } } as unknown as Drive115, 'mock')
    const signal = new AbortController().signal
    const result = source.getFolderFileLabels('12', signal)
    await vi.advanceTimersByTimeAsync(199)
    expect(getFiles).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await result)[DRIVE115_PAGE_LIMIT]).toEqual({
      fid: 'last',
      starred: true,
      labels: [{ id: 'rare', name: '收藏片', color: '' }],
    })
    expect(getFiles.mock.calls.map(([request]) => request.offset)).toEqual([0, DRIVE115_PAGE_LIMIT])
    expect(await source.getFolderFileLabels('12', signal)).toHaveLength(DRIVE115_PAGE_LIMIT + 1)
    expect(getFiles).toHaveBeenCalledTimes(2)
  })
})
