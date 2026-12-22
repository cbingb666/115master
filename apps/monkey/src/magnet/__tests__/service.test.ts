// @vitest-environment jsdom

import type { IRequest, RequestOptions, ResponseType } from '@115master/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { createMagnetService, digestKey, outcome } from '../service'
import { setQuickFolder } from '../settings'

const gmStore = vi.hoisted(() => new Map<string, unknown>())

vi.mock('$', () => ({
  GM_getValue: (key: string, fallback: unknown) => (gmStore.has(key) ? gmStore.get(key) : fallback),
  GM_setValue: (key: string, value: unknown) => {
    gmStore.set(key, value)
  },
  GM_deleteValue: (key: string) => {
    gmStore.delete(key)
  },
  GM_addValueChangeListener: vi.fn(),
  GM_removeValueChangeListener: vi.fn(),
}))

const magnetA = `magnet:?xt=urn:btih:${'aa'.repeat(20)}&dn=alpha`
const magnetB = `magnet:?xt=urn:btih:${'bb'.repeat(20)}&dn=beta`

describe('direct magnet service', () => {
  let uid: number | null
  let defaultCid: string
  let submitCalls: Array<{ cid: string, urls: string[] }>
  let submitResponder: (urls: string[], cid: string) => Promise<Response>

  function makeMockRequest(): IRequest {
    const handle = async (url: string, options: RequestOptions = {}): Promise<ResponseType> => {
      const target = new URL(url)
      if (options.params) {
        for (const [k, v] of Object.entries(options.params)) {
          if (v !== undefined)
            target.searchParams.set(k, String(v))
        }
      }
      if (target.hostname === 'my.115.com')
        return Response.json({ state: Boolean(uid), data: { uid: uid ?? 0 } })
      if (target.pathname === '/offine/downpath')
        return Response.json({ state: true, data: [{ file_id: defaultCid, file_name: '云下载' }] })
      if (target.pathname === '/files') {
        const cid = target.searchParams.get('cid') ?? '0'
        if (cid === '404')
          return Response.json({ state: true, data: [], path: [{ cid: '0', name: '全部文件' }], count: 0 })
        return Response.json({
          state: true,
          data: [{ cid: '303', fc: 0, n: '电影' }, { cid: '304', fc: 1, n: 'ignore.mkv' }],
          path: cid === '0' ? [{ cid: '0', name: '根目录' }] : [{ cid: '0', name: '根目录' }, { cid, name: '自定义目录' }],
          count: 2,
        })
      }
      if (target.hostname === 'clouddownload.115.com') {
        const data = (options.data ?? {}) as Record<string, string>
        const cid = data.wp_path_id ?? ''
        const urls = Object.entries(data)
          .filter(([k]) => k.startsWith('url['))
          .map(([, v]) => v)
        submitCalls.push({ cid, urls })
        return submitResponder(urls, cid)
      }
      throw new Error(`unexpected request: ${target.href}`)
    }
    return {
      request: handle,
      get: (url, opts) => handle(url, { ...opts, method: 'GET' }),
      post: (url, opts) => handle(url, { ...opts, method: 'POST' }),
    }
  }

  beforeEach(() => {
    gmStore.clear()
    uid = 1001
    defaultCid = '202'
    submitCalls = []
    submitResponder = async urls => Response.json({
      state: true,
      result: urls.map(url => ({ state: true, url })),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('submits quick download to default folder, deduplicates for 30s, and notifies offlineChangedAt', async () => {
    const service = createMagnetService(makeMockRequest())
    expect(await service.quickDownload(magnetA)).toBe('accepted')
    expect(submitCalls).toEqual([{ cid: '202', urls: [magnetA] }])
    expect(typeof gmStore.get(GM_VALUE_KEY.MAGNET_OFFLINE_CHANGED_AT)).toBe('number')

    // 30 秒内重复点击直接拦截
    expect(await service.quickDownload(magnetA)).toBe('duplicate')
    expect(submitCalls).toHaveLength(1)
  })

  it('reads custom quick folder from GM_getValue by uid and fails closed when unavailable', async () => {
    const service = createMagnetService(makeMockRequest())
    setQuickFolder('1001', '888')
    expect(await service.quickDownload(magnetA)).toBe('accepted')
    expect(submitCalls[0]?.cid).toBe('888')

    setQuickFolder('1001', '404')
    expect(await service.quickDownload(magnetB)).toBe('directory')
    expect(submitCalls).toHaveLength(1)
  })

  it('returns login when unauthenticated and account when uid changes mid-flow', async () => {
    const service = createMagnetService(makeMockRequest())
    uid = null
    expect(await service.quickDownload(magnetA)).toBe('login')
    expect(await service.browseFolders('0', 0)).toBe('login')

    uid = 2002
    expect(await service.browseFolders('0', 0, '1001')).toBe('account')
    expect(await service.submitBatch('1001', '0', [magnetA])).toBe('account')
  })

  it('handles batch partial failure and clears rejected dedupe key while keeping accepted key', async () => {
    submitResponder = async () => Response.json({
      state: true,
      result: [
        { state: false, url: magnetB },
        { state: true, url: magnetA },
      ],
    })
    const service = createMagnetService(makeMockRequest())
    const reply = await service.submitBatch('1001', '303', [magnetA, magnetB])
    expect(reply).toEqual({ accepted: 1, failed: [1] })

    // 已受理的 magnetA 在 30 秒防重窗口内
    expect(await service.quickDownload(magnetA)).toBe('duplicate')
    /** 被拒绝的 magnetB 可以重试 */
    submitResponder = async urls => Response.json({ state: true, result: urls.map(url => ({ state: true, url })) })
    expect(await service.quickDownload(magnetB)).toBe('accepted')
  })

  it('keeps unknown sentinel to avoid auto-retrying ambiguous failures', async () => {
    submitResponder = async () => {
      throw new Error('network timeout')
    }
    const service = createMagnetService(makeMockRequest())
    expect(await service.quickDownload(magnetA)).toBe('unknown')
    expect(submitCalls).toHaveLength(1)

    // 再次提交相同链接仍返回 unknown 且不再发起网络 POST
    expect(await service.quickDownload(magnetA)).toBe('unknown')
    expect(submitCalls).toHaveLength(1)
  })

  it('computes identical SHA-256 digest key even without crypto.subtle (http:// fallback)', async () => {
    const webCryptoKey = await digestKey('1001', magnetA)
    vi.stubGlobal('crypto', {})
    const fallbackKey = await digestKey('1001', magnetA)
    expect(fallbackKey).toBe(webCryptoKey)
    expect(outcome({ state: true, result: [{ state: true }] } as never)).toBe('accepted')
    expect(outcome({ state: false, code: 10008, message: 'err' } as never)).toBe('rejected')
  })
})
