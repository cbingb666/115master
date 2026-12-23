// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { ForegroundLookupResult } from '@115master/media-library'
import type { GalleryResult, SourceContext } from '../sources'
import { createSourceId } from '@115master/file-index'
import { describe, expect, it, vi } from 'vitest'
import { bindLibraryAwareResolve, createForegroundConcurrencyGate } from '../useGalleryRows'

function makeVideo(fid: string, name: string): Share.Entity.FileItem {
  return {
    fid,
    cid: '100',
    fc: 1,
    iv: 1,
    n: name,
    s: 1_000_000,
    t: '1700000000',
    tu: '1700000000',
    pc: `pc_${fid}`,
    sha: `sha_${fid}`,
  } as unknown as Share.Entity.FileItem
}

function makeCtx(signal = new AbortController().signal): SourceContext {
  return {
    signal,
    read: vi.fn(),
  }
}

describe('bindLibraryAwareResolve & foreground fan-out concurrency gate', () => {
  it('short-circuits on unmatched and allSourcesCooldown terminal states with zero source.resolve fallback calls', async () => {
    const sourceId = createSourceId('115', 'u101')
    const fallbackResolve = vi.fn(async (): Promise<GalleryResult> => ({
      meta: { status: 'ready', stills: [] },
      stills: [],
      confirmed: true,
    }))
    const fromMediaRecord = vi.fn((): GalleryResult => ({
      meta: { status: 'ready', stills: [] },
      stills: [],
      confirmed: true,
    }))

    const requestForeground = vi.fn<() => Promise<ForegroundLookupResult>>()
      .mockResolvedValueOnce({
        hit: 'unmatched',
        elapsedMs: 120,
        failureReason: '无命中来源',
        onlineCompleted: true,
      })
      .mockResolvedValueOnce({
        hit: 'failed',
        elapsedMs: 10,
        failureReason: '豆瓣限流冷却中',
        allSourcesCooldown: true,
        retryAfterMs: 60_000,
        onlineCompleted: true,
      })
      .mockResolvedValueOnce({
        hit: 'failed',
        elapsedMs: 5_000,
        failureReason: '超时 5s',
        onlineCompleted: true,
      })

    const mediaLibrary = {
      isEnabled: true,
      snapshot: { uid: 'u101' } as never,
      getCurrentSourceId: () => sourceId,
      getLocalRecordForFile: vi.fn(async () => ({})),
      requestForeground,
    }

    const video = makeVideo('f1', 'UnknownFilm.2024.mkv')
    const resolver = bindLibraryAwareResolve(
      mediaLibrary as never,
      { resolve: fallbackResolve, fromMediaRecord },
      video,
      false,
      undefined,
    )

    /** 1. unmatched 终态直接短路，不回落 source.resolve */
    const unmatched = await resolver(makeCtx())
    expect(unmatched.confirmed).toBe(true)
    expect(unmatched.meta.status).toBe('ready')
    expect(unmatched.meta.detail).toBe('无命中来源')
    expect(fallbackResolve).not.toHaveBeenCalled()

    /** 2. allSourcesCooldown 终态直接映射为 unavailable + retryAt，不回落 source.resolve */
    const cooled = await resolver(makeCtx())
    expect(cooled.confirmed).toBe(false)
    expect(cooled.status).toBe('unavailable')
    expect(cooled.meta.status).toBe('unavailable')
    expect(cooled.meta.retryAt).toBeGreaterThan(Date.now())
    expect(fallbackResolve).not.toHaveBeenCalled()

    /** 3. 已完成线上源查询但失败（如超时 5s）也不再触发二次重刮 */
    const failed = await resolver(makeCtx())
    expect(failed.confirmed).toBe(false)
    expect(failed.status).toBe('unavailable')
    expect(failed.meta.detail).toBe('超时 5s')
    expect(fallbackResolve).not.toHaveBeenCalled()

    /** 仅当坏图换源（ctx.bad 非空）时才允许回落到长廊 source.resolve */
    const badCtx: SourceContext = { ...makeCtx(), bad: new Set(['img-1']) }
    await resolver(badCtx)
    expect(fallbackResolve).toHaveBeenCalledTimes(1)
  })

  it('caps concurrent foreground viewport fan-out via createForegroundConcurrencyGate', async () => {
    const sourceId = createSourceId('115', 'u101')
    const gate = createForegroundConcurrencyGate(5)
    let active = 0
    let maxActive = 0
    const resolvers: Array<() => void> = []

    const mediaLibrary = {
      isEnabled: true,
      snapshot: { uid: 'u101' } as never,
      getCurrentSourceId: () => sourceId,
      getLocalRecordForFile: vi.fn(async () => ({})),
      requestForeground: vi.fn(async (): Promise<ForegroundLookupResult> => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
        active -= 1
        return { hit: 'unmatched', elapsedMs: 10, onlineCompleted: true }
      }),
    }
    const source = {
      resolve: vi.fn(),
      fromMediaRecord: vi.fn(),
    }

    const tasks = Array.from({ length: 12 }, (_, idx) => {
      const resolveRow = bindLibraryAwareResolve(
        mediaLibrary as never,
        source as never,
        makeVideo(`f_${idx}`, `Film_${idx}.2024.mkv`),
        false,
        undefined,
        gate,
      )
      return resolveRow(makeCtx())
    })

    // 等待前 5 个进入执行
    for (let i = 0; i < 6; i += 1)
      await Promise.resolve()
    expect(maxActive).toBe(5)
    expect(gate.getActiveCount()).toBe(5)

    /** 逐批放行全部 12 个请求，最大并发始终 <= 5 */
    let completed = 0
    while (completed < 12) {
      if (resolvers.length > 0) {
        const batch = resolvers.splice(0, resolvers.length)
        completed += batch.length
        batch.forEach(done => done())
      }
      await Promise.resolve()
    }

    await Promise.all(tasks)
    expect(maxActive).toBe(5)
    expect(gate.getActiveCount()).toBe(0)
    expect(source.resolve).not.toHaveBeenCalled()
  })
})
