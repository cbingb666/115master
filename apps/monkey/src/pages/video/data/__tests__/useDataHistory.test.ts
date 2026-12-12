// @vitest-environment jsdom

import { Core } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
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

const api = vi.hoisted(() => ({ getFilesHistory: vi.fn(), updateFilesHistory: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: api } }))

const apps: ReturnType<typeof createApp>[] = []

function mount() {
  let history!: ReturnType<typeof useDataHistory>
  const app = createApp({
    setup() {
      history = useDataHistory()
      return () => null
    },
  })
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
  api.getFilesHistory.mockResolvedValue({ data: { time: 0, add_time: 0 } })
  api.updateFilesHistory.mockResolvedValue({ state: true })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('useDataHistory 播放进度同步策略', () => {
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
      { silentGlobalError: true },
    )

    await vi.advanceTimersByTimeAsync(30_000)
    history.handleTimeupdate(34.9)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    history.handleTimeupdate(35.4)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 35 }),
      { silentGlobalError: true },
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
      { silentGlobalError: true },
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
      { silentGlobalError: true },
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
      { silentGlobalError: true },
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
      { silentGlobalError: true },
    )
  })

  it('起播保护：点击恢复解锁不重复发同值，且兼容先 seeked 再 restored 的顺序', async () => {
    api.getFilesHistory.mockResolvedValue({ data: { time: 3600, add_time: 1000 } })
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
      { silentGlobalError: true },
    )
  })

  it('起播保护：主动 Seek 跳到新位置解锁，原地 <= 2s reload seek 不误解锁', async () => {
    api.getFilesHistory.mockResolvedValue({ data: { time: 3600, add_time: 1000 } })
    const { history } = mount()
    await history.fetch('A')

    history.handleSeek(1.2)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.updateFilesHistory).not.toHaveBeenCalled()

    history.handleSeek(120.7)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 120 }),
      { silentGlobalError: true },
    )
  })

  it('起播保护：累计实际播放满 15s 解锁，暂停等待不计入 15s', async () => {
    api.getFilesHistory.mockResolvedValue({ data: { time: 3600, add_time: 1000 } })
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
      { silentGlobalError: true },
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
      { silentGlobalError: true },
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
      { silentGlobalError: true },
    )

    /** 切后台 visibilitychange(hidden) 使用 keepalive 先落盘再发，紧随其后的同值 pagehide 不重复发包，成功后清理 localStorage */
    const hiddenReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(hiddenReq.promise)
    history.handleTimeupdate(180)
    setVisibilityState('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(5)
    expect(getPendingHistory('B')?.time).toBe(180)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 180 }),
      { keepalive: true, silentGlobalError: true },
    )
    hiddenReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory('B')).toBeUndefined()

    /** 关页 pagehide 使用 keepalive 先落盘再发 */
    const pagehideReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(pagehideReq.promise)
    history.handleTimeupdate(210)
    window.dispatchEvent(new Event('pagehide'))
    expect(getPendingHistory('B')?.time).toBe(210)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 210 }),
      { keepalive: true, silentGlobalError: true },
    )
    pagehideReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(getPendingHistory('B')).toBeUndefined()

    // 卸载组件冲刷当前脏进度
    history.handleTimeupdate(222)
    unmount()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'B', time: 222 }),
      { silentGlobalError: true },
    )
  })

  it('单飞串行 latest-wins：前一个请求未返回时只保留最新值并串行发送，keepalive 可并发落盘保底', async () => {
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
      { silentGlobalError: true },
    )

    /** 非 keepalive 请求在飞时触发 pagehide，keepalive 应立即落盘并发送保底；且后续切集 urgent 冲刷在在飞请求完成后立即发出 */
    const slowReq = deferred<{ state: boolean }>()
    api.updateFilesHistory.mockReturnValueOnce(slowReq.promise)
    await vi.advanceTimersByTimeAsync(5_000)
    history.handleSeek(200)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)

    history.handleTimeupdate(205)
    window.dispatchEvent(new Event('pagehide'))
    expect(getPendingHistory('A')?.time).toBe(205)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(4)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 205 }),
      { keepalive: true, silentGlobalError: true },
    )

    history.handleTimeupdate(218)
    await history.fetch('B')
    slowReq.resolve({ state: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(5)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 218 }),
      { silentGlobalError: true },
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
    expect(getPendingHistory('A')?.time).toBe(300)
    const syncAfter429 = readSyncState()
    expect(syncAfter429.cooldownUntil).toBe(Date.now() + 120_000)
    expect(syncAfter429.consecutiveFailures).toBe(1)

    /** 另一实例（模拟另一标签页）在冷却期内即使 GET /files/history 成功，仍严格遵守共享 429 冷却，仅暂存 localStorage */
    const tab2 = mount()
    api.getFilesHistory.mockResolvedValueOnce({ data: { time: 0, add_time: 0 } })
    await tab2.history.fetch('B')
    expect(readSyncState().cooldownUntil).toBe(Date.now() + 120_000)
    expect(readSyncState().cooldownKind).toBe('rate')
    tab2.history.handleSeek(400)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(getPendingHistory('B')?.time).toBe(400)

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
    expect(listPendingHistories()).toHaveLength(1)

    // 5s 后自动补传第二条
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(3)
    expect(listPendingHistories()).toHaveLength(0)
    stopBoot()

    // 2. CaptchaRequired (911) 与 SessionExpired (990001) 均静默熔断 5 分钟，但后续 GET 成功后可提前解除 auth 熔断
    for (const code of [Core.Drive115ErrorCode.CaptchaRequired, Core.Drive115ErrorCode.SessionExpired]) {
      localStorage.clear()
      api.updateFilesHistory.mockRejectedValueOnce(new Core.Drive115Error('blocked', code))
      const session = mount()
      await session.history.fetch('C')
      session.history.handleSeek(88)
      await vi.advanceTimersByTimeAsync(1_500)
      expect(readSyncState().cooldownUntil).toBe(Date.now() + 300_000)
      expect(readSyncState().cooldownKind).toBe('auth')
      expect(getPendingHistory('C')?.time).toBe(88)
      session.unmount()

      const recovered = mount()
      await recovered.history.fetch('D')
      expect(readSyncState().cooldownUntil).toBe(0)
      expect(readSyncState().cooldownKind).toBeNull()
      recovered.unmount()
    }
  })

  it('重开同视频时按 updatedAt 与 remote.add_time 比较决定采用本地补传或放弃旧本地', async () => {
    const now = Date.now()
    const remoteOlderSec = Math.floor((now - 60_000) / 1000)
    const remoteNewerSec = Math.floor((now + 60_000) / 1000)

    // 场景 1：本地未同步记录更新于远端 -> 优先展示本地进度、保持起播保护并后台补传
    upsertPendingHistory({ pickCode: 'A', time: 720, updatedAt: now }, now)
    api.getFilesHistory.mockResolvedValueOnce({ data: { time: 100, add_time: remoteOlderSec } })
    const s1 = mount()
    await s1.history.fetch('A')
    expect(s1.history.lastTime.value).toBe(720)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ pick_code: 'A', time: 720 }),
      { silentGlobalError: true },
    )
    expect(getPendingHistory('A')).toBeUndefined()

    // 起播保护仍生效，0.5s 不会覆写 720
    s1.history.handleTimeupdate(0.5)
    await vi.advanceTimersByTimeAsync(35_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    s1.unmount()

    // 场景 2：他端更新过（remote.add_time * 1000 >= pending.updatedAt）-> 丢弃旧本地采用远端
    upsertPendingHistory({ pickCode: 'B', time: 300, updatedAt: now }, now)
    api.getFilesHistory.mockResolvedValueOnce({ data: { time: 900, add_time: remoteNewerSec } })
    const s2 = mount()
    await s2.history.fetch('B')
    expect(s2.history.lastTime.value).toBe(900)
    expect(getPendingHistory('B')).toBeUndefined()
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    s2.unmount()
  })

  it('historyStore 边界容错：损坏 JSON 不抛错、超 7 天自动过期、最多保留 50 条最新记录', () => {
    localStorage.setItem(PENDING_STORAGE_KEY, '{invalid-json')
    localStorage.setItem(SYNC_STATE_STORAGE_KEY, 'not-json')
    expect(listPendingHistories()).toEqual([])
    expect(readSyncState()).toEqual({
      lastWriteAt: 0,
      cooldownUntil: 0,
      consecutiveFailures: 0,
      cooldownKind: null,
    })

    const now = Date.now()
    // 过期记录被清理
    upsertPendingHistory({ pickCode: 'EXPIRED', time: 10, updatedAt: now - PENDING_TTL_MS - 1_000 }, now)
    expect(getPendingHistory('EXPIRED', now)).toBeUndefined()

    // 超过 50 条只保留最新 50 条
    for (let i = 1; i <= PENDING_MAX_ENTRIES + 5; i += 1) {
      upsertPendingHistory({ pickCode: `P${i}`, time: i * 10, updatedAt: now + i }, now + i)
    }
    const entries = listPendingHistories(now + 100)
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
    expect(getPendingHistory('A')?.time).toBe(210)

    await vi.advanceTimersByTimeAsync(500)
    slowWrite.reject(new Error('network reset'))
    await vi.advanceTimersByTimeAsync(0)

    expect(getPendingHistory('A')?.time).toBe(210)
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
    expect(getPendingHistory('A')?.time).toBe(110)

    // 冷却期结束后重开同一视频并播到 500s，旧实例绝不能再把 110s 倒灌写回
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)

    api.getFilesHistory.mockResolvedValueOnce({ data: { time: 500, add_time: Math.floor(Date.now() / 1000) + 10 } })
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

    api.getFilesHistory.mockResolvedValueOnce({ state: true, data: { time: 0, add_time: 0 } })
    api.updateFilesHistory.mockResolvedValueOnce({ state: false, code: 50001, message: '写入繁忙' })
    const s2 = mount()
    await s2.history.fetch('B')
    s2.history.handleSeek(150)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(getPendingHistory('B')?.time).toBe(150)
    expect(readSyncState().cooldownUntil).toBeGreaterThan(Date.now())
    expect(readSyncState().cooldownKind).toBe('transient')
  })

  it('待补传写入在 5s 冷却排队期间点击恢复，不会误删尚未落库的远端补传', async () => {
    const first = mount()
    await first.history.fetch('X')
    first.history.handleSeek(40)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
    first.unmount()

    const now = Date.now()
    upsertPendingHistory({ pickCode: 'A', time: 720, updatedAt: now }, now)
    api.getFilesHistory.mockResolvedValueOnce({
      state: true,
      data: { time: 100, add_time: Math.floor((now - 60_000) / 1000) },
    })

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
      { silentGlobalError: true },
    )
    expect(getPendingHistory('A')).toBeUndefined()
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
  expect(getPendingHistory('A')?.time).toBe(42)
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(1)
  window.dispatchEvent(new Event('pagehide'))
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
  expect(api.updateFilesHistory).toHaveBeenLastCalledWith(
    expect.objectContaining({ time: 42 }),
    expect.objectContaining({ keepalive: true }),
  )
  heartbeat.resolve({ state: true })
  await vi.advanceTimersByTimeAsync(0)
  expect(getPendingHistory('A')).toBeUndefined()
})

it('迟到的心跳响应不能将已确认的新进度回退到旧值', async () => {
  const heartbeat = deferred<{ state: boolean }>()
  api.updateFilesHistory.mockReturnValueOnce(heartbeat.promise)
  const { history } = mount()
  await history.fetch('A')
  await vi.advanceTimersByTimeAsync(30_000)
  history.handleTimeupdate(42)
  history.handleTimeupdate(48)
  window.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  heartbeat.resolve({ state: true })
  await vi.advanceTimersByTimeAsync(0)
  window.dispatchEvent(new Event('pagehide'))
  expect(api.updateFilesHistory).toHaveBeenCalledTimes(2)
})
