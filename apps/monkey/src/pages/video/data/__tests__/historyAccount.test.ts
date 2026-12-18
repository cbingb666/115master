// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { drive115 } from '@/utils/drive115Instance'
import { clearHistoryAccount, historyAccount, onHistoryStorage, verifyHistoryAccount } from '../historyAccount'
import { hlsSourceRequests, originalSourceRequests } from '../videoSourceRequests'

const replace = vi.hoisted(() => vi.fn())
vi.mock('@/app/router', () => ({
  router: { currentRoute: { value: { name: 'video', fullPath: '/video/A' } }, replace },
}))
vi.mock('@/app/captcha', () => ({ showCaptcha: vi.fn() }))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequest: class {} }))

const request = vi.fn<typeof fetch>()
const user = (uid: string) => Response.json({ state: true, data: { uid } })

beforeEach(() => {
  replace.mockClear()
  vi.stubGlobal('fetch', request.mockReset())
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearHistoryAccount()
})

it('身份核验限流只通知当前请求退避，不广播退出', async () => {
  const limited = vi.fn()
  const broadcast = vi.spyOn(Storage.prototype, 'setItem')
  request.mockResolvedValueOnce(new Response('Retry later', { status: 429, headers: { 'Retry-After': '30' } }))
  expect(await verifyHistoryAccount(limited)).toBeUndefined()
  expect(limited).toHaveBeenCalledWith(30_000)
  expect(broadcast).not.toHaveBeenCalled()
})

it.each([
  () => Promise.reject(new Error('offline')),
  () => Promise.resolve(Response.json({ state: false })),
  () => Promise.resolve(Response.json({ state: '0', data: { uid: '101' } })),
  () => Promise.resolve(user('')),
])('短暂断网或 UID 不明时暂停授权，同 UID 复核后沿用本次播放（%#）', async (unverified) => {
  const broadcast = vi.spyOn(Storage.prototype, 'setItem')
  request.mockResolvedValueOnce(user('101'))
    .mockImplementationOnce(unverified)
    .mockResolvedValueOnce(user('101'))
  const first = await verifyHistoryAccount()
  expect(first?.uid).toBe('101')
  expect(await verifyHistoryAccount()).toBeUndefined()
  expect(historyAccount.value).toBe(first)
  expect(first?.signal.aborted).toBe(false)
  expect(await verifyHistoryAccount()).toBe(first)
  expect(replace).not.toHaveBeenCalled()
  expect(broadcast).not.toHaveBeenCalled()
})

it.each(['退出', '换号', '同账号复核'])('%s后迟到的 401 不会触发登录、清屏或广播', async (action) => {
  let finish!: (value: Response) => void
  request.mockResolvedValueOnce(user('101'))
    .mockReturnValueOnce(new Promise(resolve => finish = resolve))
    .mockResolvedValueOnce(user(action === '同账号复核' ? '101' : '202'))
  await verifyHistoryAccount()
  const pending = verifyHistoryAccount()
  if (action === '退出')
    clearHistoryAccount()
  const account = await verifyHistoryAccount()
  const broadcast = vi.spyOn(Storage.prototype, 'setItem')
  finish(new Response(null, { status: 401 }))
  expect(await pending).toBeUndefined()
  expect(historyAccount.value).toBe(account)
  expect(account?.signal.aborted).toBe(false)
  expect(replace).not.toHaveBeenCalled()
  expect(broadcast).not.toHaveBeenCalled()
  if (action !== '同账号复核')
    expect(request.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
})

it('当前核验明确失效时取消播放、广播并走登录', async () => {
  const broadcast = vi.spyOn(Storage.prototype, 'setItem')
  request.mockResolvedValueOnce(user('101')).mockResolvedValueOnce(Response.json({ state: false, errNo: 990001 }))
  const account = await verifyHistoryAccount()
  expect(await verifyHistoryAccount()).toBeUndefined()
  expect(historyAccount.value).toBeUndefined()
  expect(account?.signal.aborted).toBe(true)
  expect(replace).toHaveBeenCalledOnce()
  expect(broadcast).toHaveBeenCalledExactlyOnceWith('115_master_history_reset', '1')
})

it('冷启动期间跨标签退出，取消首次核验和在途片源，清掉预打开与缓存', async () => {
  let finish!: (value: Response) => void
  request.mockReturnValueOnce(new Promise(resolve => finish = resolve))
  const checking = verifyHistoryAccount()
  const download = vi.spyOn(drive115.video, 'getFileDownloadUrl')
    .mockResolvedValue({ url: { url: 'https://video.example/A.mp4' } })
  let finishSource!: () => void
  vi.spyOn(drive115.video, 'getM3u8').mockImplementation(() => new Promise(resolve => finishSource = () => resolve([])))
  await originalSourceRequests.get('A', 'playback')
  originalSourceRequests.prepareOpen('A')
  const loading = hlsSourceRequests.get('A', 'playback')
  await Promise.resolve()
  const broadcast = vi.spyOn(Storage.prototype, 'setItem')
  onHistoryStorage(new StorageEvent('storage', { key: '115_master_history_reset', newValue: '1' }))
  finish(user('101'))
  finishSource()
  expect(await checking).toBeUndefined()
  await expect(loading).rejects.toHaveProperty('name', 'AbortError')
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  expect(originalSourceRequests.takeOpen('A')).toBeUndefined()
  await originalSourceRequests.get('A', 'playback')
  expect(download).toHaveBeenCalledTimes(2)
  expect(broadcast).not.toHaveBeenCalled()
})
