// @vitest-environment jsdom

import { Core } from '@115master/drive115'
import { createToastService, toastServiceKey } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import * as accounts from '../historyAccount'
import { clearHistoryAccount, historyAccount, historyProgress, verifyHistoryAccount } from '../historyAccount'
import { historyPrivacy } from '../historyPrivacy'
import {
  getPendingHistory,
  listPendingHistories,
  PENDING_MAX_ENTRIES,
  PENDING_STORAGE_KEY,
  PENDING_TTL_MS,
  readSyncState,
  SYNC_STATE_STORAGE_KEY,
  upsertPendingHistory,
} from '../historyStore'
import { flushPendingHistories, startPendingHistoryBootSync } from '../historySync'
import { useDataHistory } from '../useDataHistory'

const api = vi.hoisted(() => ({ getUserAq: vi.fn(), getFilesHistory: vi.fn(), updateFilesHistory: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api, user: api } }))

const uid = '101'
const user = (uid: string) => ({ state: true, data: { uid } })
function remote(pickCode: string, time = 0, addTime = 1000) {
  return {
    state: true,
    data: { pick_code: pickCode, time, add_time: addTime },
  }
}
function pending(pickCode: string, time: number, updatedAt: number, baseTime = 0, addTimeSec = 1000) {
  return {
    id: crypto.randomUUID(),
    pickCode,
    time,
    updatedAt,
    base: { time: baseTime, done: false, addTimeSec },
  }
}

const apps: ReturnType<typeof createApp>[] = []

function mount(onWarning = vi.fn()) {
  let history!: ReturnType<typeof useDataHistory>
  const toastService = createToastService()
  vi.spyOn(toastService, 'warning').mockImplementation((...args) => {
    onWarning(...args)
    return { id: 'mock', update: () => {}, dismiss: () => {}, hide: () => {}, destroy: () => {} }
  })
  const app = createApp({
    setup() {
      history = useDataHistory()
      return () => null
    },
  })
  app.provide(toastServiceKey, toastService)
  app.mount(document.createElement('div'))
  apps.push(app)
  return { history, unmount: () => {
    const index = apps.indexOf(app)
    if (index >= 0)
      apps.splice(index, 1)
    app.unmount()
  } }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
  vi.resetAllMocks()
  localStorage.clear()
  setVisibilityState('visible')
  api.getUserAq.mockResolvedValue(user(uid))
  api.getFilesHistory.mockImplementation(async ({ pick_code }) => remote(pick_code))
  api.updateFilesHistory.mockResolvedValue({ state: true })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  clearHistoryAccount()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('useDataHistory 播放进度同步策略', () => {
  it.each([[82, undefined], ['82', 0], [0, 82]])('个人断点拒绝外层 %s 或内层 %s 的分享来源，不恢复、不补传、不影响新个人记录', async (outer, inner) => {
    const { history } = mount()
    upsertPendingHistory(uid, pending('A', 17, Date.now(), 8))
    const result = { state: true, share_id: outer, data: { ...remote('A', 8).data, share_id: inner } }
    api.getFilesHistory.mockResolvedValue(result)
    await expect(history.fetch('A', 'recent')).rejects.toThrow('播放历史来源不符')
    expect(history.lastTime.value).toBe(0)
    history.handleSeek(17)
    history.handleEnded(34)
    history.flush('leave')
    await flushPendingHistories()
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 9))
    await history.fetch('A')
    expect(history.lastTime.value).toBe(9)
  })

  it('撤销个人历史时中止在途请求，拒绝迟到成功、后续写零与重连补传', async () => {
    const { history } = mount()
    const late = deferred<unknown>()
    api.updateFilesHistory.mockReturnValueOnce(late.promise)
    await history.fetch('A', 'recent', '1')
    history.handleSeek(17)
    history.flush('leave')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledOnce()
    const signal = api.updateFilesHistory.mock.calls[0]![1].signal
    history.handleSeek(21)
    historyPrivacy(historyAccount.value!).revoke({ fid: '1' })
    expect(signal.aborted).toBe(true)
    expect(history.isinit.value).toBe(false)
    late.resolve(remote('A', 17))
    history.handleEnded(34)
    history.flush('leave')
    await vi.runAllTimersAsync()
    await flushPendingHistories()
    expect(historyProgress.value).toBeUndefined()
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
    expect(api.updateFilesHistory).toHaveBeenCalledOnce()
  })

  it('普通盘明确私密的结果不允许手动恢复，迟到的同文件成功响应不能绕过撤销', async () => {
    const first = mount().history
    const second = mount().history
    const late = deferred<unknown>()
    api.getFilesHistory.mockReturnValueOnce(late.promise)
    const read = first.fetch('A', 'recent')
    await vi.advanceTimersByTimeAsync(0)
    api.getFilesHistory.mockResolvedValueOnce({ ...remote('A', 8), hidden: true })
    await expect(second.fetch('A')).rejects.toThrow('播放历史已隐藏')
    late.resolve(remote('A', 8))
    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
    for (const history of [first, second]) {
      expect(history.lastTime.value).toBe(0)
      expect(history.freshTime.value).toBeUndefined()
      history.handleSeek(17)
      history.flush('leave')
    }
    await vi.runAllTimersAsync()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it('断点明确属于另一文件时不恢复或写回', async () => {
    const { history } = mount()
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { ...remote('A', 8).data, file_id: 2 } })
    await expect(history.fetch('A', 'recent', '1')).rejects.toThrow('播放历史文件不匹配')
    history.handleSeek(17)
    history.flush('leave')
    await vi.runAllTimersAsync()
    expect(history.lastTime.value).toBe(0)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it.each([{ is_private: 1 }, { hidden: '1' }, { is_hidden: true }])('明确隐私信号 %o 阻断恢复、结束写零、补传与本地断点', async (fields) => {
    const { history } = mount()
    upsertPendingHistory(uid, pending('A', 19, Date.now(), 8))
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { ...remote('A', 8).data, ...fields } })
    await expect(history.fetch('A', 'recent')).rejects.toThrow('播放历史已隐藏')
    expect(history.lastTime.value).toBe(0)
    expect(history.freshTime.value).toBeUndefined()
    history.handleRestored(8)
    history.handleSeek(17)
    history.handlePause(17)
    history.handleEnded(30)
    history.flush('leave')
    await vi.advanceTimersByTimeAsync(60_000)
    await flushPendingHistories()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
    expect(historyProgress.value).toBeUndefined()
    api.getFilesHistory.mockResolvedValueOnce(remote('B', 9))
    await history.fetch('B')
    expect(history.lastTime.value).toBe(9)
    api.getUserAq.mockResolvedValue(user('202'))
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 7))
    await history.fetch('A', 'recent')
    expect(history.lastTime.value).toBe(7)
  })

  it.each([{ is_private: 1 }, { share_id: 82 }])('重连读到冲突 %o 会终止重试并跳过旧进度', async (fields) => {
    upsertPendingHistory(uid, pending('A', 17, Date.now(), 8))
    api.getFilesHistory.mockResolvedValueOnce({ state: true, ...fields, data: remote('A', 8).data })
    await flushPendingHistories()
    await vi.advanceTimersByTimeAsync(60_000)
    await flushPendingHistories()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
  })

  it('30s 心跳且变动 >= 5s 才写入，并按整秒向下取整且静默全局错误', async () => {
    const { history } = mount()
    await history.fetch('A')

    await vi.advanceTimersByTimeAsync(29_000)
    history.handleTimeupdate(29.8)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1_000)
    history.handleTimeupdate(4.9)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    history.handleTimeupdate(30.9)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 30 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    await vi.advanceTimersByTimeAsync(30_000)
    history.handleTimeupdate(34.9)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    history.handleTimeupdate(35.4)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 35 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('seek 1.5s 防抖合并连续跳转，且受 5s 最小写间隔约束自动补发最新值', async () => {
    const { history } = mount()
    await history.fetch('A')

    history.handleSeeking()
    history.handleSeek(30.4)
    await vi.advanceTimersByTimeAsync(1_000)
    history.handleSeeking()
    history.handleSeek(42.9)
    await vi.advanceTimersByTimeAsync(1_499)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 42 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    // 距上次写入不足 5s，继续跳转应延后至 5s 最小写间隔结束补发最新值
    await vi.advanceTimersByTimeAsync(1_000)
    history.handleSeek(80.2)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    history.handleSeek(95.7)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 95 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('pause 1s 确认：1s 内恢复播放或开始 seeking 不上报，持续暂停满 1s 才上报', async () => {
    const { history } = mount()
    await history.fetch('A')

    // 暂停后 500ms 恢复播放
    history.handlePause(20.6)
    await vi.advanceTimersByTimeAsync(500)
    history.handleTimeupdate(21.1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    // 暂停后 500ms 开始拖动 seeking
    history.handlePause(25.2)
    await vi.advanceTimersByTimeAsync(500)
    history.handleSeeking()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    // 持续暂停满 1s 触发写入
    history.handlePause(60.8)
    await vi.advanceTimersByTimeAsync(999)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 60 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    // 5s 最小写间隔内再次持续暂停，需等待间隔结束后再写
    await vi.advanceTimersByTimeAsync(2_000)
    history.handlePause(70.3)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 70 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('起播保护：点击恢复解锁不重复发同值，且兼容先 seeked 再 restored 的顺序', async () => {
    api.getFilesHistory.mockResolvedValue(remote('A', 3600))
    const { history } = mount()
    await history.fetch('A')
    expect(history.isinit.value).toBe(true)
    expect(history.lastTime.value).toBe(3600)

    // 起播前几秒和原地小幅 reload seek 都不覆写远端 3600
    history.handleTimeupdate(0.5)
    history.handleTimeupdate(2.0)
    history.handleSeek(2.5)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    // 模拟 ResumePlayback：先 seeked(3600) 后 restored(3600)，不应重复上报 3600
    history.handleSeek(3600)
    history.handleRestored(3600)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    // 解锁后正常记录后续进度
    await vi.advanceTimersByTimeAsync(30_000)
    history.handleTimeupdate(3630.4)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 3630 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it.each(['读取断点前', '读取断点后'])('重播%s开始拖动，先收到 timeupdate 再收到 seeked，退出时仍保留用户选点', async (when) => {
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 34))
    const { history, unmount } = mount()
    const reading = history.fetch('A')
    if (when === '读取断点前')
      history.handleSeeking()
    await reading
    if (when === '读取断点后') {
      history.handleTimeupdate(0.2)
      history.handleSeeking()
    }
    history.handleTimeupdate(12.24)
    history.handleSeek(12.24)
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([12])
  })

  it.each([
    [4.2, []],
    [12.24, [12]],
  ] as const)('慢读完成前已收到 seeked(%s)，原地换源仍保护旧断点', async (target, expected) => {
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 80))
    const { history, unmount } = mount()
    const reading = history.fetch('A')
    history.handleTimeupdate(4.2)
    history.handleSeeking()
    history.handleTimeupdate(target)
    history.handleSeek(target)
    await reading
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual(expected)
  })

  it('起播保护：主动 Seek 跳到新位置解锁，原地 <= 2s reload seek 不误解锁', async () => {
    api.getFilesHistory.mockResolvedValue(remote('A', 3600))
    const { history } = mount()
    await history.fetch('A')

    history.handleSeeking()
    history.handleTimeupdate(1.2)
    history.handleSeek(1.2)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    history.handleSeek(120.7)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 120 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('起播保护：累计实际播放满 15s 解锁，暂停等待不计入 15s', async () => {
    api.getFilesHistory.mockResolvedValue(remote('A', 3600))
    const { history } = mount()
    await history.fetch('A')

    history.handleTimeupdate(1)
    for (let t = 2; t <= 11; t += 1) {
      await vi.advanceTimersByTimeAsync(1_000)
      history.handleTimeupdate(t)
    }
    // 累计仅 10s，暂停 30s 不增加有效播放时长
    history.handlePause(11)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    // 继续播放 5s（累计达到 15s）后解锁并上报当前时间
    for (let t = 12; t <= 16; t += 1) {
      await vi.advanceTimersByTimeAsync(1_000)
      history.handleTimeupdate(t)
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 16 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('读取历史失败后保持未初始化且绝不写远端，迟到查询不能覆盖新会话', async () => {
    api.getFilesHistory.mockRejectedValueOnce(new Error('network error'))
    const { history } = mount()
    await expect(history.fetch('A')).rejects.toThrow('network error')
    expect(history.isinit.value).toBe(false)

    history.handleTimeupdate(50)
    history.handleSeek(120)
    history.handlePause(120)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    /** 迟到的旧查询不能覆盖新会话或已清理的会话 */
    const slowA = deferred<{ data: { time: number, add_time: number } }>()
    api.getFilesHistory.mockReturnValueOnce(slowA.promise)
    const pendingA = history.fetch('A')
    await vi.advanceTimersByTimeAsync(0)
    await history.fetch('B')
    history.clear()
    slowA.resolve({ data: { time: 5400, add_time: 1000 } })
    await pendingA
    expect(history.lastTime.value).toBe(0)
    expect(history.isinit.value).toBe(false)
  })

  it('切集、卸载、播完、切后台与关页立即绕过 5s 冷却冲刷脏进度，绝不串写新视频', async () => {
    const { history, unmount } = mount()
    await history.fetch('A')

    // 先产生一次写入，使当前处于 5s 冷却内
    history.handleSeek(100)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    // 2s 后更新进度并切集到 B，应立刻绕过 5s 冷却把 A 的脏进度写给 A，绝不写给 B
    await vi.advanceTimersByTimeAsync(2_000)
    history.handleSeek(240)
    await history.fetch('B')
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 240 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)

    // B 播完绕过冷却上报完整时长
    history.handleSeek(10)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)
    history.handleEnded(300.9)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(4)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 300 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    /** 切后台 visibilitychange(hidden) 使用 keepalive 先落盘再发，紧随其后的同值 pagehide 不重复发包，成功后清理 localStorage */
    const hiddenReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(hiddenReq.promise)
    history.handleTimeupdate(180)
    setVisibilityState('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(5)
    expect(getPendingHistory(uid, 'B')?.time).toBe(180)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 180 }),
      { keepalive: true, silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
    hiddenReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory(uid, 'B')).toBeUndefined()

    /** 关页 pagehide 使用 keepalive 先落盘再发 */
    const pagehideReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(pagehideReq.promise)
    history.handleTimeupdate(210)
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory(uid, 'B')?.time).toBe(210)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 210 }),
      { keepalive: true, silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
    pagehideReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory(uid, 'B')).toBeUndefined()

    // 卸载组件冲刷当前脏进度
    history.handleTimeupdate(222)
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 222 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('前一个请求未返回时先将最新值落盘，切集与关页也按同片顺序写入', async () => {
    const firstReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(firstReq.promise)

    const { history } = mount()
    await history.fetch('A')

    history.handleSeek(50)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    // 第一个请求耗时 6s，期间连续多次更新，期间绝不发出第二个非 keepalive 请求
    await vi.advanceTimersByTimeAsync(2_000)
    history.handleSeek(100)
    await vi.advanceTimersByTimeAsync(1_500)
    history.handleSeek(160)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    // 第一个请求完成后，按 5s 最小写间隔串行发送最新值 160（丢弃中间的 100）
    firstReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 160 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )

    const slowReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(slowReq.promise)
    await vi.advanceTimersByTimeAsync(5_000)
    history.handleSeek(200)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)

    history.handleTimeupdate(205)
    window.dispatchEvent(new Event('pagehide'))
    expect(getPendingHistory(uid, 'A')?.time).toBe(205)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)

    history.handleTimeupdate(218)
    await history.fetch('B')
    slowReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(4)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 218 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
  })

  it('限流/风控静默退避、跨标签页共享冷却与跨会话/联网补传', async () => {
    // 1. RateLimited (retryAfterMs > 60s) 写入失败暂存并触发跨标签页共享冷却
    api.updateFilesHistory.mockRejectedValueOnce(
      new Core.Drive115Error('429', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 120_000 }),
    )
    const tab1 = mount()
    await tab1.history.fetch('A')
    tab1.history.handleSeek(300)
    await vi.advanceTimersByTimeAsync(1_500)

    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(getPendingHistory(uid, 'A')?.time).toBe(300)
    const syncAfter429 = readSyncState(uid)
    expect(syncAfter429.cooldownUntil).toBe(Date.now() + 120_000)
    expect(syncAfter429.consecutiveFailures).toBe(1)

    /** 另一实例（模拟另一标签页）在冷却期内即使 GET /files/history 成功，仍严格遵守共享 429 冷却，仅暂存 localStorage */
    const tab2 = mount()
    api.getFilesHistory.mockResolvedValueOnce(remote('B'))
    await tab2.history.fetch('B')
    expect(readSyncState(uid).cooldownUntil).toBe(Date.now() + 120_000)
    expect(readSyncState(uid).cooldownKind).toBe('rate')
    tab2.history.handleSeek(400)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(getPendingHistory(uid, 'B')?.time).toBe(400)

    // 卸载两个标签页，模拟关闭后再由跨会话启动/联网补传
    tab1.unmount()
    tab2.unmount()

    // 冷却期内 flushPendingHistories 不打接口
    await flushPendingHistories()
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    // 冷却结束后通过 online 事件 / startPendingHistoryBootSync 顺序补传并清理
    await vi.advanceTimersByTimeAsync(120_000)
    const stopBoot = startPendingHistoryBootSync()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(listPendingHistories(uid)).toHaveLength(1)

    // 5s 后自动补传第二条
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)
    expect(listPendingHistories(uid)).toHaveLength(0)
    stopBoot()

    // 2. CaptchaRequired (911) 与 SessionExpired (990001) 均静默熔断 5 分钟，但后续 GET 成功后可提前解除 auth 熔断
    for (const code of [Core.Drive115ErrorCode.CaptchaRequired, Core.Drive115ErrorCode.SessionExpired]) {
      localStorage.clear()
      api.updateFilesHistory.mockRejectedValueOnce(new Core.Drive115Error('blocked', code))
      const session = mount()
      await session.history.fetch('C')
      session.history.handleSeek(88)
      await vi.advanceTimersByTimeAsync(1_500)
      expect(readSyncState(uid).cooldownUntil).toBe(Date.now() + 300_000)
      expect(readSyncState(uid).cooldownKind).toBe('auth')
      expect(getPendingHistory(uid, 'C')?.time).toBe(88)
      session.unmount()

      const recovered = mount()
      await recovered.history.fetch('D')
      expect(readSyncState(uid).cooldownUntil).toBe(0)
      expect(readSyncState(uid).cooldownKind).toBeNull()
      recovered.unmount()
    }
  })

  it('重开同视频时按 updatedAt 与 remote.add_time 比较决定采用本地补传或放弃旧本地', async () => {
    const now = Date.now()
    const remoteOlderSec = Math.floor((now - 60_000) / 1000)
    const remoteNewerSec = Math.floor((now + 60_000) / 1000)

    // 场景 1：本地未同步记录更新于远端 -> 优先展示本地进度、保持起播保护并后台补传
    upsertPendingHistory(uid, pending('A', 720, now, 100, remoteOlderSec), now)
    api.getFilesHistory.mockResolvedValue(remote('A', 100, remoteOlderSec))
    const s1 = mount()
    await s1.history.fetch('A')
    expect(s1.history.lastTime.value).toBe(720)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 720 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
    expect(getPendingHistory(uid, 'A')).toBeUndefined()

    // 起播保护仍生效，0.5s 不会覆写 720
    s1.history.handleTimeupdate(0.5)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    s1.unmount()

    // 场景 2：他端更新过（remote.add_time * 1000 >= pending.updatedAt）-> 丢弃旧本地采用远端
    upsertPendingHistory(uid, pending('B', 300, now), now)
    api.getFilesHistory.mockResolvedValueOnce(remote('B', 900, remoteNewerSec))
    const s2 = mount()
    await s2.history.fetch('B')
    expect(s2.history.lastTime.value).toBe(900)
    expect(getPendingHistory(uid, 'B')).toBeUndefined()
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    s2.unmount()
  })

  it('historyStore 边界容错：损坏 JSON 不抛错、超 7 天自动过期、最多保留 50 条最新记录', () => {
    localStorage.setItem(`${PENDING_STORAGE_KEY + uid}:A`, '{invalid-json')
    localStorage.setItem(SYNC_STATE_STORAGE_KEY + uid, 'not-json')
    expect(listPendingHistories(uid)).toEqual([])
    expect(readSyncState(uid)).toEqual({
      lastWriteAt: 0,
      cooldownUntil: 0,
      consecutiveFailures: 0,
      cooldownKind: null,
    })

    const now = Date.now()
    // 过期记录被清理
    upsertPendingHistory(uid, pending('EXPIRED', 10, now - PENDING_TTL_MS - 1_000), now)
    expect(getPendingHistory(uid, 'EXPIRED', now)).toBeUndefined()

    // 超过 50 条只保留最新 50 条
    for (let i = 1; i <= PENDING_MAX_ENTRIES + 5; i += 1) {
      upsertPendingHistory(uid, pending(`P${i}`, i * 10, now + i), now + i)
    }
    const entries = listPendingHistories(uid, now + 100)
    expect(entries).toHaveLength(PENDING_MAX_ENTRIES)
    expect(entries[0]?.pickCode).toBe(`P${PENDING_MAX_ENTRIES + 5}`)
    expect(entries.some(entry => entry.pickCode === 'P1')).toBe(false)
  })

  it('较早发出的写入失败不能覆盖较晚 keepalive 已落盘的最新进度', async () => {
    const slowWrite = deferred<{ state: boolean }>()
    const keepaliveWrite = deferred<{ state: boolean }>()
    api.updateFilesHistory
      .mockReturnValueOnce(slowWrite.promise)
      .mockReturnValueOnce(keepaliveWrite.promise)

    const { history } = mount()
    await history.fetch('A')

    history.handleSeek(200)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(500)
    history.handleTimeupdate(210)
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory(uid, 'A')?.time).toBe(210)

    await vi.advanceTimersByTimeAsync(500)
    slowWrite.reject(new Error('network reset'))
    await vi.advanceTimersByTimeAsync(0)

    expect(getPendingHistory(uid, 'A')?.time).toBe(210)
    keepaliveWrite.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
  })

  it('组件卸载时若在飞写入触发 429，旧实例不残留僵尸定时器且不会覆写重开后的新进度', async () => {
    const firstReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(firstReq.promise)

    const oldInstance = mount()
    await oldInstance.history.fetch('A')
    oldInstance.history.handleSeek(100)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    oldInstance.history.handleTimeupdate(110)
    oldInstance.unmount()

    firstReq.reject(new Core.Drive115Error('429', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 60_000 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory(uid, 'A')?.time).toBe(110)

    // 冷却期结束后重开同一视频并播到 500s，旧实例绝不能再把 110s 倒灌写回
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    api.getFilesHistory.mockResolvedValueOnce(remote('A', 500, Math.floor(Date.now() / 1000) + 10))
    const newInstance = mount()
    await newInstance.history.fetch('A')
    await vi.advanceTimersByTimeAsync(65_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
  })

  it('读取或写入返回非限流 { state: false } 业务失败时分别保持未初始化与保留本地待补传并退避', async () => {
    api.getFilesHistory.mockResolvedValueOnce({ state: false, code: 50001, message: '系统繁忙' })
    const s1 = mount()
    await expect(s1.history.fetch('A')).rejects.toThrow('系统繁忙')
    expect(s1.history.isinit.value).toBe(false)
    s1.history.handleSeek(90)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    s1.unmount()

    api.getFilesHistory.mockResolvedValueOnce(remote('B', 0, 0))
    api.updateFilesHistory.mockResolvedValueOnce({ state: false, code: 50001, message: '写入繁忙' })
    const s2 = mount()
    await s2.history.fetch('B')
    s2.history.handleSeek(150)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(getPendingHistory(uid, 'B')?.time).toBe(150)
    expect(readSyncState(uid).cooldownUntil).toBeGreaterThan(Date.now())
    expect(readSyncState(uid).cooldownKind).toBe('transient')
  })

  it('待补传写入在 5s 冷却排队期间点击恢复，不会误删尚未落库的远端补传', async () => {
    const first = mount()
    await first.history.fetch('X')
    first.history.handleSeek(40)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    first.unmount()

    const now = Date.now()
    const older = Math.floor((now - 60_000) / 1000)
    upsertPendingHistory(uid, pending('A', 720, now, 100, older), now)
    api.getFilesHistory.mockResolvedValue(remote('A', 100, older))

    const second = mount()
    await second.history.fetch('A')
    // 仍处于 5s 写间隔内，(A, 720) 排队等待补传
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    // 用户在 5s 内点击恢复（先触发 seeked 再触发 handleRestored）
    second.history.handleSeek(720)
    second.history.handleRestored(720)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 720 }),
      { silentGlobalError: true, signal: expect.any(AbortSignal) },
    )
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
  })
})

it('切后台时相同在途心跳只写本地，关页仍以 keepalive 保底', async () => {
  const heartbeat = deferred<{ state: boolean }>()
  api.updateFilesHistory.mockReturnValueOnce(heartbeat.promise)
  const { history } = mount()
  await history.fetch('A')
  await vi.advanceTimersByTimeAsync(30_000)
  history.handleTimeupdate(42)
  await vi.advanceTimersByTimeAsync(100)
  setVisibilityState('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(getPendingHistory(uid, 'A')?.time).toBe(42)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
  window.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
  expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
    expect.objectContaining({ time: 42 }),
    expect.objectContaining({ keepalive: true }),
  )
  heartbeat.resolve({ state: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(getPendingHistory(uid, 'A')).toBeUndefined()
})

it('迟到的心跳响应不能将已确认的新进度回退到旧值', async () => {
  const heartbeat = deferred<{ state: boolean }>()
  api.updateFilesHistory.mockReturnValueOnce(heartbeat.promise)
  const { history } = mount()
  await history.fetch('A')
  await vi.advanceTimersByTimeAsync(30_000)
  history.handleTimeupdate(42)
  await vi.advanceTimersByTimeAsync(0)
  history.handleTimeupdate(48)
  window.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  heartbeat.resolve({ state: true })
  await vi.advanceTimersByTimeAsync(0)
  window.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
})

describe('播放历史账号和断点', () => {
  it('同 UID 复用身份，换号或退出后拒绝旧的核验结果', async () => {
    const first = await verifyHistoryAccount()
    api.getUserAq.mockResolvedValueOnce(user('101'))
    expect(await verifyHistoryAccount()).toBe(first)
    const slow = deferred<ReturnType<typeof user>>()
    api.getUserAq.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(user('202'))
    const old = verifyHistoryAccount()
    const second = await verifyHistoryAccount()
    expect(first?.signal.aborted).toBe(true)
    slow.resolve(user(uid))
    expect(await old).toBeUndefined()
    expect(historyAccount.value).toBe(second)
    const late = verifyHistoryAccount()
    clearHistoryAccount()
    expect(second?.signal.aborted).toBe(true)
    expect(await late).toBeUndefined()
    expect(historyAccount.value).toBeUndefined()
  })

  it.each([null, 0, '', {}, ' 101 ', Number.MAX_SAFE_INTEGER + 1])('无法确认 UID %j 时不读取也不写入', async (id) => {
    api.getUserAq.mockResolvedValue({ state: true, data: { uid: id } })
    const { history } = mount()
    await expect(history.fetch('A')).rejects.toThrow('无法确认播放历史账号')
    history.handleSeek(120)
    history.handleEnded(300)
    await vi.advanceTimersByTimeAsync(2000)
    expect(history.isinit.value).toBe(false)
    expect(api.getFilesHistory).not.toHaveBeenCalled()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it('旧片查询中换账号再切集，迟到的读请求不能清空新账号的断点', async () => {
    const old = deferred<ReturnType<typeof remote>>()
    api.getFilesHistory.mockReturnValueOnce(old.promise).mockResolvedValueOnce(remote('B', 42))
    const { history } = mount()
    const reading = history.fetch('A')
    await vi.advanceTimersByTimeAsync(0)
    api.getUserAq.mockResolvedValue(user('202'))
    await history.fetch('B')
    old.resolve(remote('A', 12))
    await reading
    expect(history.freshTime.value).toBe(42)
    expect(history.lastTime.value).toBe(42)
  })

  it.each([remote('A', 90), { state: true, data: { time: 90 } }])('读前读后账号不同，即使断点有效也不初始化 %j', async (response) => {
    api.getUserAq.mockResolvedValueOnce(user(uid)).mockResolvedValue(user('202'))
    api.getFilesHistory.mockResolvedValue(response)
    const { history } = mount()
    await history.fetch('A')
    expect(history.lastTime.value).toBe(0)
    expect(history.freshTime.value).toBeUndefined()
    expect(history.isinit.value).toBe(false)
    history.handleEnded(120)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it('发送前身份失效即停写，旧账号的待补传不会归属下一个账号', async () => {
    const { history } = mount()
    await history.fetch('A')
    history.handleSeek(39)
    api.getUserAq.mockImplementationOnce(async () => {
      clearHistoryAccount()
      return user(uid)
    })
    await vi.advanceTimersByTimeAsync(1500)
    expect(historyAccount.value).toBeUndefined()
    expect(historyProgress.value).toBeUndefined()
    expect(history.isinit.value).toBe(false)
    api.getUserAq.mockResolvedValue(user('202'))
    await flushPendingHistories()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')?.time).toBe(39)
    expect(listPendingHistories('202')).toEqual([])
  })

  it('换号中止在途写，旧回包不影响新账号的同名文件、补传和退避', async () => {
    const late = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(late.promise)
    const { history } = mount()
    await history.fetch('A')
    history.handleSeek(50)
    await vi.advanceTimersByTimeAsync(1500)
    const signal: AbortSignal = api.updateFilesHistory.mock.calls[0]![1].signal
    api.getUserAq.mockResolvedValue(user('202'))
    await verifyHistoryAccount()
    expect(signal.aborted).toBe(true)
    expect(historyProgress.value).toBeUndefined()
    expect(history.isinit.value).toBe(false)
    await history.fetch('A')
    history.handleSeek(20)
    await vi.advanceTimersByTimeAsync(1500)
    late.reject(new Core.Drive115Error('429', Core.Drive115ErrorCode.RateLimited))
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([50, 20])
    expect(readSyncState('202').cooldownUntil).toBe(0)
    expect(getPendingHistory(uid, 'A')?.time).toBe(50)
    expect(historyProgress.value).toMatchObject({ uid: '202', seconds: 20 })
  })

  it('普通视频缺少回显提取码时保留手动提示，直接拖动退出只写本次请求的视频', async () => {
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { time: 13 } })
    const { history, unmount } = mount()
    await history.fetch('A')
    expect(history.lastTime.value).toBe(13)
    expect(history.freshTime.value).toBeUndefined()
    history.handleTimeupdate(0.3)
    history.handlePause(0.3)
    history.flush('hidden')
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    history.handleSeeking()
    history.handleTimeupdate(24.14)
    history.handleSeek(24.14)
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => [data.pick_code, data.time])).toEqual([['A', 24]])
  })

  it('普通视频切集后忽略迟到的缺码断点', async () => {
    const read = deferred<object>()
    api.getFilesHistory.mockReturnValueOnce(read.promise).mockResolvedValueOnce(remote('B', 8))
    const { history } = mount()
    const opening = history.fetch('A')
    await vi.advanceTimersByTimeAsync(0)
    await history.fetch('B')
    read.resolve({ state: true, data: { time: 13 } })
    await opening
    expect(history.lastTime.value).toBe(8)
    expect(history.freshTime.value).toBe(8)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it.each([
    [{ state: false, data: { time: 13 } }, Core.Drive115Error, '获取播放历史失败'],
    [{ state: true, code: 500, data: { time: 13 } }, Error, '播放历史数据无效'],
  ])('单片响应明确报错时不按缺码兼容 %j', async (response, errorType, message) => {
    api.getFilesHistory.mockResolvedValueOnce(response)
    const { history, unmount } = mount()
    const reading = history.fetch('A')
    await expect(reading).rejects.toBeInstanceOf(errorType)
    await expect(reading).rejects.toThrow(message)
    expect(history.lastTime.value).toBe(0)
    history.handleSeek(24)
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  })

  it.each([
    null,
    [],
    {},
    { pick_code: 'B', time: 42 },
    { pick_code: undefined, time: 42 },
    { pick_code: '', time: 42 },
    { pick_code: null, time: 42 },
    { pick_code: 1, time: 42 },
    { category: 2, time: 42 },
    { share_id: '1', time: 42 },
    { time: 42, duration: 41 },
    { pick_code: 'A', time: null },
    { pick_code: 'A', time: '' },
    { pick_code: 'A', time: -1 },
    { pick_code: 'A', time: true },
    { pick_code: 'A', time: 42, duration: 41 },
    { pick_code: 'A', time: 42, play_long: 'invalid' },
    { pick_code: 'A', time: 42, watch_end: 2 },
  ])('异常单条 %j 不产生断点，也不清零或冲刷进度', async (data) => {
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data })
    const { history } = mount()
    const expectedMessage = data && typeof data === 'object' && 'share_id' in data
      ? '播放历史来源不符'
      : '播放历史数据无效'
    await expect(history.fetch('A')).rejects.toThrow(expectedMessage)
    history.handleTimeupdate(0)
    history.handleSeek(0)
    history.handlePause(0)
    history.handleEnded(180)
    history.flush('pagehide')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(history.freshTime.value).toBeUndefined()
    expect(historyProgress.value).toBeUndefined()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(listPendingHistories(uid)).toHaveLength(0)
  })

  it.each([{ watch_end: true }, { watch_end: '1' }, { played_end: 1 }])('明确完播 %j 时隐藏断点并保留起播保护', async (end) => {
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { pick_code: 'A', time: 41, ...end } })
    const { history } = mount()
    await history.fetch('A')
    expect(history.lastTime.value).toBe(0)
    expect(history.freshTime.value).toBeUndefined()
    history.handleTimeupdate(1)
    history.handlePause(1)
    history.flush('leave')
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(historyProgress.value).toBeUndefined()
  })

  it('仅发布真实进度，恢复、起播及普通读取不伪造观看，回退与播完按事件记录', async () => {
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { pick_code: 'A', time: '42', play_long: 300 } })
    const { history } = mount()
    await history.fetch('A')
    expect(history.freshTime.value).toBe(42)
    history.handleTimeupdate(0)
    history.handleSeek(42)
    history.handleRestored(42)
    history.handleTimeupdate(42)
    expect(historyProgress.value).toBeUndefined()
    history.handleSeek(12.5)
    expect(historyProgress.value).toEqual({ uid, pickCode: 'A', seconds: 12, done: false, watchedAt: Date.now() / 1000 })
    history.handleEnded(300)
    history.clear()
    expect(historyProgress.value).toMatchObject({ seconds: 300, done: true })
    expect(history.freshTime.value).toBeUndefined()
    clearHistoryAccount()
    expect(historyProgress.value).toBeUndefined()
  })
})

describe('重开、重连和多标签', () => {
  it.each([13, 24])('缺码回包的时间为 %s 秒，重开和联网都不能据此补传或删除待传进度', async (time) => {
    const entry = pending('A', 24, Date.now(), 13)
    upsertPendingHistory(uid, entry)
    api.getFilesHistory.mockResolvedValue({ state: true, data: { time, add_time: 1000 } })
    const { history, unmount } = mount()
    await history.fetch('A')
    expect(history.lastTime.value).toBe(time)
    expect(history.freshTime.value).toBeUndefined()
    await vi.advanceTimersByTimeAsync(0)
    unmount()
    await flushPendingHistories()
    expect(api.getFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')).toEqual(entry)
  })

  it('普通视频缺码时读取的版本不能作为拖动写入失败后的补传依据', async () => {
    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { time: 13, add_time: 1000 } })
      .mockResolvedValue(remote('A', 13))
    api.updateFilesHistory.mockRejectedValueOnce(new Error('offline'))
    const { history, unmount } = mount()
    await history.fetch('A')
    history.handleSeek(24)
    unmount()
    await vi.advanceTimersByTimeAsync(15_000)
    await flushPendingHistories()
    expect(api.getFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenCalledOnce()
    expect(getPendingHistory(uid, 'A')?.time).toBe(24)
  })

  it('旧版无归属的待传和冷却不能被当前用户认领', async () => {
    localStorage.setItem('115_master_video_history_pending_v1', JSON.stringify([{ pickCode: 'A', time: 45, updatedAt: Date.now() }]))
    localStorage.setItem('115_master_video_history_sync_state_v1', JSON.stringify({ cooldownUntil: Date.now() + 60000 }))
    await flushPendingHistories()
    const { history } = mount()
    await history.fetch('A')
    expect(history.lastTime.value).toBe(0)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    history.handleSeek(10)
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
  })

  it('重开时有本地断点也不能用作 freshTime，较新远端即使回退也优先', async () => {
    upsertPendingHistory(uid, pending('A', 720, Date.now(), 40))
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 40)).mockResolvedValueOnce(remote('A', 12, 1001))
    const { history } = mount()
    await history.fetch('A')
    expect(history.freshTime.value).toBeUndefined()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')).toBeUndefined()
    expect(history.lastTime.value).toBe(12)
  })

  it.each([undefined, 0, 999, 1000])('缺少时间或远端版本冲突 %s，重开和联网均不能覆盖', async (addTime) => {
    upsertPendingHistory(uid, pending('A', 720, Date.now(), 40))
    api.getFilesHistory.mockResolvedValue({ state: true, data: { pick_code: 'A', time: 12, add_time: addTime } })
    await flushPendingHistories()
    const { history } = mount()
    await history.fetch('A')
    expect(history.freshTime.value).toBe(12)
    expect(history.lastTime.value).toBe(12)
    history.handleRestored(12)
    history.flush('leave')
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    expect(getPendingHistory(uid, 'A')?.time).toBe(720)
  })

  it('远端版本未变时能补传回退，远端更新时不被旧队列较大的播放秒数覆盖', async () => {
    upsertPendingHistory(uid, pending('A', 12, Date.now(), 120))
    upsertPendingHistory(uid, pending('B', 300, Date.now() - 1000, 60))
    api.getFilesHistory.mockImplementation(async ({ pick_code }) => pick_code === 'A' ? remote('A', 120) : remote('B', 5, 1001))
    await Promise.all([flushPendingHistories(), flushPendingHistories()])
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([12])
    expect(listPendingHistories(uid)).toHaveLength(0)
  })

  it('补传读取中或写入中新入队的同毫秒值不会被覆盖或删除', async () => {
    const read = deferred<ReturnType<typeof remote>>()
    const write = deferred<{ state: boolean }>()
    upsertPendingHistory(uid, pending('A', 100, Date.now()))
    api.getFilesHistory.mockReturnValueOnce(read.promise)
    const first = flushPendingHistories()
    await vi.advanceTimersByTimeAsync(0)
    upsertPendingHistory(uid, pending('A', 80, Date.now()))
    read.resolve(remote('A'))
    await first
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    api.updateFilesHistory.mockReturnValueOnce(write.promise)
    const second = flushPendingHistories()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledWith(expect.objectContaining({ time: 80 }), expect.anything())
    upsertPendingHistory(uid, pending('A', 40, Date.now()))
    write.resolve({ state: true })
    await second
    expect(getPendingHistory(uid, 'A')?.time).toBe(40)
  })

  it('活跃播放和另一标签的重开、联网补传不会同时写同一文件', async () => {
    const first = mount()
    const second = mount()
    await first.history.fetch('A')
    first.history.handleSeek(60)
    await second.history.fetch('A')
    second.history.handleSeek(80)
    await vi.advanceTimersByTimeAsync(1500)
    await flushPendingHistories()
    second.unmount()
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([60])
    expect(historyProgress.value).toMatchObject({ seconds: 60 })
  })
})

it('另一标签登出时清屏并取消尚未发送的暂停写', async () => {
  const stop = startPendingHistoryBootSync()
  try {
    const { history } = mount()
    api.getFilesHistory.mockResolvedValueOnce(remote('A', 40))
    await history.fetch('A')
    const account = historyAccount.value
    history.handleRestored(40)
    history.handlePause(60)
    window.dispatchEvent(new StorageEvent('storage', { key: '115_master_history_reset', newValue: '1' }))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(account?.signal.aborted).toBe(true)
    expect(historyAccount.value).toBeUndefined()
    expect(historyProgress.value).toBeUndefined()
    expect(history.lastTime.value).toBe(0)
    expect(history.freshTime.value).toBeUndefined()
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
  }
  finally {
    stop()
  }
})

it('当 Web Locks 被其他标签持有时只读，对方释放后下一次操作可接手', async () => {
  let available = false
  vi.stubGlobal('navigator', {
    locks: {
      async request(_key: string, _options: object, run: (lock: object | null) => Promise<void>) {
        return run(available ? {} : null)
      },
    },
  })
  try {
    const { history } = mount()
    await history.fetch('A')
    history.handleSeek(60)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    available = true
    history.handleSeek(30)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([30])
    expect(historyProgress.value).toMatchObject({ pickCode: 'A', seconds: 30 })
  }
  finally {
    vi.unstubAllGlobals()
  }
})

it('写入中拖回上次已同步的秒数也要保留最新选择', async () => {
  const first = deferred<{ state: boolean }>()
  api.updateFilesHistory.mockReturnValueOnce(first.promise)
  api.getFilesHistory.mockResolvedValueOnce(remote('A', 30))
  const { history } = mount()
  await history.fetch('A')
  history.handleSeek(60)
  await vi.advanceTimersByTimeAsync(1_500)
  history.handleSeek(30)
  history.flush('leave')
  first.resolve({ state: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([60, 30])
})

it('后续离线进度与最近一次确认的写回版本比较，不能误删正常回退', async () => {
  const { history } = mount()
  await history.fetch('A')
  api.updateFilesHistory.mockResolvedValueOnce(remote('A', 90, 2000)).mockRejectedValueOnce(new Error('offline'))
  history.handleSeek(90)
  await vi.advanceTimersByTimeAsync(6000)
  history.handleSeek(40)
  await vi.advanceTimersByTimeAsync(1500)
  api.getFilesHistory.mockResolvedValueOnce(remote('A', 90, 2000))
  await vi.advanceTimersByTimeAsync(15000)
  expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([90, 40, 40])
  expect(getPendingHistory(uid, 'A')).toBeUndefined()
})

it('单条已提供时长且距尾只剩 5 秒时，不提供自动跳转的断点', async () => {
  api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { pick_code: 'A', time: 95, duration: 100 } })
  const { history } = mount()
  await history.fetch('A')
  expect(history.freshTime.value).toBeUndefined()
  expect(historyProgress.value).toBeUndefined()
})

it('补传核对中关页也要尊重另一端更新的回退', async () => {
  const check = deferred<ReturnType<typeof remote>>()
  const { history } = mount()
  await history.fetch('A')
  api.updateFilesHistory.mockRejectedValueOnce(new Error('offline'))
  history.handlePause(90)
  api.getFilesHistory.mockReturnValueOnce(check.promise).mockResolvedValue(remote('A', 12, 2000))
  await vi.advanceTimersByTimeAsync(16_000)
  expect(api.getFilesHistory).toHaveBeenCalledTimes(2)
  window.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  expect(getPendingHistory(uid, 'A')?.time).toBe(90)
  check.resolve(remote('A', 12, 2000))
  await vi.advanceTimersByTimeAsync(0)
  expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([90])
  expect(getPendingHistory(uid, 'A')).toBeUndefined()
})

it.each(['当前会话', '重开', '切后台', '延迟确认'])('前次写入确认后，已排队的回退断网后能在%s补传', async (mode) => {
  const first = deferred<ReturnType<typeof remote>>()
  api.updateFilesHistory.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('offline'))
  const { history, unmount } = mount()
  await history.fetch('A')
  history.handleSeek(90)
  await vi.advanceTimersByTimeAsync(1500)
  history.handleSeek(40)
  await vi.advanceTimersByTimeAsync(1500)
  expect(getPendingHistory(uid, 'A')?.time).toBe(40)
  if (mode === '切后台') {
    history.flush('hidden')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
  }
  if (mode === '延迟确认')
    await vi.advanceTimersByTimeAsync(1100)
  const version = mode === '延迟确认' ? Math.floor(Date.now() / 1000) : 2000
  first.resolve(remote('A', 90, version))
  await vi.advanceTimersByTimeAsync(5000)
  if (mode === '重开')
    unmount()
  api.getFilesHistory.mockResolvedValue(remote('A', 90, version))
  await vi.advanceTimersByTimeAsync(15_000)
  if (mode === '重开')
    await flushPendingHistories()
  expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([90, 40, 40])
  expect(getPendingHistory(uid, 'A')).toBeUndefined()
})

it('先前写入确认时不修改其他来源同毫秒替换的后继进度', async () => {
  const first = deferred<ReturnType<typeof remote>>()
  api.updateFilesHistory.mockReturnValueOnce(first.promise)
  const { history } = mount()
  await history.fetch('A')
  history.handleSeek(90)
  await vi.advanceTimersByTimeAsync(1500)
  history.handleSeek(40)
  await vi.advanceTimersByTimeAsync(1500)
  const other = pending('A', 12, Date.now())
  upsertPendingHistory(uid, other)
  first.resolve(remote('A', 90, 2000))
  await vi.advanceTimersByTimeAsync(5000)
  expect(getPendingHistory(uid, 'A')).toEqual(other)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
})

it('慢读期间选点暂停，读取后立即返回也只冲刷用户最后选择', async () => {
  const read = deferred<ReturnType<typeof remote>>()
  api.getFilesHistory.mockReturnValueOnce(read.promise)
  const { history, unmount } = mount()
  const opening = history.fetch('A')
  await vi.advanceTimersByTimeAsync(0)
  history.handleSeek(90)
  history.handleSeeking()
  history.handleSeek(75)
  history.handlePause(75)
  await vi.advanceTimersByTimeAsync(5000)
  expect(api.updateFilesHistory).not.toHaveBeenCalled()
  read.resolve(remote('A', 40))
  await opening
  expect(history.freshTime.value).toBeUndefined()
  unmount()
  await vi.advanceTimersByTimeAsync(0)
  expect(api.updateFilesHistory.mock.calls.map(([data]) => [data.pick_code, data.time])).toEqual([['A', 75]])
  expect(historyProgress.value).toMatchObject({ uid, pickCode: 'A', seconds: 75 })
})

it.each(['失败', '切片', '切号', '原地跳转'])('慢读期间%s丢弃暂存选点，不回写也不发布进度', async (mode) => {
  const read = deferred<ReturnType<typeof remote>>()
  api.getFilesHistory.mockReturnValueOnce(read.promise)
  const { history } = mount()
  const opening = history.fetch('A')
  await vi.advanceTimersByTimeAsync(0)
  history.handleSeek(mode === '原地跳转' ? 1 : 75)
  history.handlePause(mode === '原地跳转' ? 1 : 75)
  if (mode === '切片')
    await history.fetch('B')
  if (mode === '切号')
    api.getUserAq.mockResolvedValue(user('202'))
  if (mode === '失败') {
    read.reject(new Error('offline'))
    await expect(opening).rejects.toThrow('offline')
  }
  else {
    read.resolve(remote('A', 40))
    await opening
  }
  history.clear()
  await vi.advanceTimersByTimeAsync(5000)
  expect(api.updateFilesHistory).not.toHaveBeenCalled()
  expect(historyProgress.value).toBeUndefined()
})

it('已取得 Web Locks 且存储满时只提示一次，在线写仍节流，失败后仍退避并核对', async () => {
  vi.stubGlobal('navigator', { locks: { request: async (_: string, _options: object, run: (lock: object) => Promise<void>) => run({}) } })
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  const addToast = vi.fn()
  try {
    const { history } = mount(addToast)
    api.updateFilesHistory.mockResolvedValueOnce(remote('A', 90, 2000)).mockRejectedValueOnce(new Error('offline'))
    await history.fetch('A')
    history.handlePause(90)
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    history.handleSeek(40)
    await vi.advanceTimersByTimeAsync(4999)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    api.getFilesHistory.mockResolvedValue(remote('A', 90, 2000))
    await vi.advanceTimersByTimeAsync(1)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([90, 40, 40])
    expect(listPendingHistories(uid)).toEqual([])
    expect(addToast).toHaveBeenCalledTimes(1)
  }
  finally {
    setItem.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('文件属性请求期间写已确认，随后读到旧断点不能自动跳转', async () => {
  api.getFilesHistory.mockResolvedValue(remote('A', 40, 1000))
  api.updateFilesHistory.mockResolvedValueOnce(remote('A', 120, 2000))
  const first = mount()
  await first.history.fetch('A')
  first.history.handleSeek(120)
  first.unmount()
  await vi.advanceTimersByTimeAsync(300)
  expect(getPendingHistory(uid, 'A')).toBeUndefined()
  const second = mount()
  await second.history.fetch('A')
  expect(second.history.freshTime.value).toBeUndefined()
  second.unmount()
  api.getFilesHistory.mockResolvedValue(remote('A', 10, 2001))
  const third = mount()
  await third.history.fetch('A')
  expect(third.history.freshTime.value).toBe(10)
})

it.each(['完成', '超时', '旧读'])('同片写入未确认就重开，%s时不自动恢复旧值', async (mode) => {
  const write = deferred<ReturnType<typeof remote>>()
  api.updateFilesHistory.mockReturnValueOnce(write.promise)
  api.getFilesHistory.mockResolvedValue(remote('A', 40))
  const first = mount()
  await first.history.fetch('A')
  first.history.handleSeek(120)
  first.unmount()
  const { history } = mount()
  const opening = history.fetch('A')
  await vi.advanceTimersByTimeAsync(100)
  expect(history.freshTime.value).toBeUndefined()
  if (mode === '超时') {
    await vi.advanceTimersByTimeAsync(3000)
    expect(history.isinit.value).toBe(true)
    expect(history.lastTime.value).toBe(120)
  }
  if (mode === '完成')
    api.getFilesHistory.mockResolvedValue(remote('A', 120, 2000))
  write.resolve(remote('A', 120, 2000))
  await vi.advanceTimersByTimeAsync(3000)
  await opening
  expect(history.freshTime.value).toBe(mode === '完成' ? 120 : undefined)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
})

it('身份核验暂时不可用，保留播放并延后补传至同一账号确认', async () => {
  const { history } = mount()
  await history.fetch('A')
  const original = historyAccount.value
  const stop = startPendingHistoryBootSync()
  const verify = vi.spyOn(accounts, 'verifyHistoryAccount').mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
  try {
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(historyAccount.value).toBe(original)
    expect(history.isinit.value).toBe(true)
    history.handlePause(90)
    await vi.advanceTimersByTimeAsync(1000)
    expect(historyAccount.value).toBe(original)
    expect(history.isinit.value).toBe(true)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([90])
  }
  finally {
    verify.mockRestore()
    stop()
  }
})

it('写入在重开核验期间完成，读到旧值也不自动跳转', async () => {
  const write = deferred<ReturnType<typeof remote>>()
  api.updateFilesHistory.mockReturnValueOnce(write.promise)
  api.getFilesHistory.mockResolvedValue(remote('A', 40))
  const first = mount()
  await first.history.fetch('A')
  first.history.handleSeek(120)
  first.unmount()
  await vi.advanceTimersByTimeAsync(0)
  const checking = deferred<ReturnType<typeof user>>()
  api.getUserAq.mockReturnValueOnce(checking.promise)
  const { history } = mount()
  const opening = history.fetch('A')
  write.resolve(remote('A', 120, 2000))
  await vi.advanceTimersByTimeAsync(0)
  checking.resolve(user(uid))
  await opening
  expect(history.freshTime.value).toBeUndefined()
  expect(history.lastTime.value).toBe(120)
})

it('慢读中切换导航即释放读取时的同片锁', async () => {
  const stale = deferred<ReturnType<typeof remote>>()
  api.getFilesHistory.mockReturnValueOnce(stale.promise)
  const { history } = mount()
  const first = history.fetch('A')
  await vi.advanceTimersByTimeAsync(0)
  await history.fetch('B')
  await history.fetch('A')
  history.handleSeek(75)
  history.flush('leave')
  await vi.advanceTimersByTimeAsync(0)
  stale.resolve(remote('A', 40))
  await first
  expect(api.updateFilesHistory.mock.calls.map(([data]) => data.time)).toEqual([75])
})
