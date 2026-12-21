import type {
  BroadcastPort,
  ClockPort,
  CycleEvent,
  DemandResult,
  DrivePort,
  Grant,
  ProviderLookupOutcome,
  ProviderLookupRequest,
  ScopeIdentityPort,
  SourceLookupPort,
  VerifiedRowContext,
} from './types.ts'
import { describe, expect, it, vi } from 'vitest'
import { createMediaIndexService } from './service.ts'
import { createMemoryMediaIndexStore } from './store/memory.ts'

function createVirtualClock(start = 1_700_000_000_000): ClockPort & { advance: (ms: number) => void } {
  let now = start
  return {
    now: () => now,
    advance(ms: number) {
      now += ms
    },
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, Math.min(ms, 0)),
    clearTimeout: handle => globalThis.clearTimeout(handle),
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function defaultGrants(extra: Partial<Grant>[] = []): Grant[] {
  const base: Grant[] = [
    { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
    { provider: 'local', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 1 },
    { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 2 },
  ]
  for (const override of extra) {
    const idx = base.findIndex(g => g.provider === override.provider)
    if (idx >= 0)
      base[idx] = { ...base[idx]!, ...override }
    else
      base.push(override as Grant)
  }
  return base
}

function makeRawVideo(fid: string, cid: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    fc: 1,
    fid,
    cid,
    n: name,
    s: '1048576',
    sha: 'a'.repeat(40),
    t: '1700000000',
    tu: '1700000100',
    play_long: 3600,
    iv: 1,
    pc: `pc-${fid}`,
    ...extra,
  }
}

function makeMovieOutcome(title: string, code: string, provider = 'JavDB'): ProviderLookupOutcome {
  return {
    result: 'hit',
    externalId: `${provider}-${code}`,
    movie: {
      title,
      originalTitle: null,
      code,
      year: 2025,
      premiered: '2025-01-01',
      runtimeMin: 90,
      plot: `${title} 简介`,
      actors: [{ name: '测试演员', personId: null, role: null, portrait: null }],
      directors: [],
      studios: ['测试厂牌'],
      genres: ['剧情'],
      tags: [],
      series: null,
      showTitle: null,
      season: null,
      episode: null,
      ratings: [{ source: provider, value: 8.5, max: 10, votes: 100 }],
      ids: [{ namespace: provider.toLowerCase(), value: code }],
    },
    art: [{ kind: 'poster', origin: provider, ref: `poster:${code}`, sort: 0 }],
  }
}

function createHarness(options: {
  scopeId?: string
  store?: ReturnType<typeof createMemoryMediaIndexStore>
  clock?: ReturnType<typeof createVirtualClock>
  drive?: Partial<DrivePort>
  lookup?: (req: ProviderLookupRequest) => Promise<ProviderLookupOutcome>
  broadcast?: BroadcastPort
  maxForegroundPending?: number
  quietMs?: number
} = {}) {
  const scopeId = options.scopeId ?? 'scope:site1:u100:main'
  const store = options.store ?? createMemoryMediaIndexStore()
  const clock = options.clock ?? createVirtualClock()
  let epoch = 1
  let sessionValid = true
  const contexts = new Map<string, VerifiedRowContext>()

  const identity: ScopeIdentityPort = {
    getScopeId: () => scopeId,
    getEpoch: () => epoch,
    isSessionValid: () => sessionValid,
    verifyContext: (contextId, fid) => {
      const ctx = contexts.get(contextId)
      if (!ctx || ctx.fid !== fid)
        return null
      return ctx
    },
  }

  const listCalls: Array<{ cid: string, offset: number, type?: number }> = []
  const lookupCalls: ProviderLookupRequest[] = []

  const drive: DrivePort = {
    listFiles: vi.fn(async (q, signal) => {
      listCalls.push({ cid: q.cid, offset: q.offset, type: q.type })
      if (options.drive?.listFiles)
        return options.drive.listFiles(q, signal)
      return { state: true, code: 0, count: 0, offset: q.offset, limit: q.limit, order: 'user_ptime', is_asc: 0, fc_mix: 1, data: [] }
    }),
    getFileInfo: vi.fn(async (fid, signal) => {
      if (options.drive?.getFileInfo)
        return options.drive.getFileInfo(fid, signal)
      return { state: true, code: 0, data: { file_id: fid, file_category: 1, parent_id: '42', availability_state: 0 } }
    }),
    readNfoBytes: vi.fn(async (nfo, signal) => {
      if (options.drive?.readNfoBytes)
        return options.drive.readNfoBytes(nfo, signal)
      return { bytes: new Uint8Array() }
    }),
    listOfflineTasks: options.drive?.listOfflineTasks,
  }

  const sources: SourceLookupPort = {
    lookup: vi.fn(async (req) => {
      lookupCalls.push(req)
      if (options.lookup)
        return options.lookup(req)
      return makeMovieOutcome(`影片 ${req.query.code ?? '未知'}`, req.query.code ?? 'DEMO-001', req.provider)
    }),
  }

  const service = createMediaIndexService({
    scopeId,
    store,
    drive,
    sources,
    identity,
    clock,
    broadcast: options.broadcast,
    autoPump: false,
    budget: { quietMs: options.quietMs ?? 0 },
    maxForegroundPending: options.maxForegroundPending ?? 16,
  })

  return {
    scopeId,
    store,
    clock,
    drive,
    sources,
    service,
    listCalls,
    lookupCalls,
    registerContext(ctx: Omit<VerifiedRowContext, 'scopeId'>) {
      contexts.set(ctx.contextId, { ...ctx, scopeId })
    },
    setEpoch(next: number) {
      epoch = next
    },
    setSessionValid(valid: boolean) {
      sessionValid = valid
    },
  }
}

describe('v0.8 后台暂停与前台单文件即时交付（7 组核心验收）', () => {
  it('v0.8-1: 全量、增量和待命时分别暂停后打开新文件 A，纯后台派发为零且 A 自动补录并即时交付', async () => {
    const bgVideos = [makeRawVideo('101', '10', 'BG-101.mp4')]
    const dirFiles: Record<string, unknown[]> = {
      10: [bgVideos[0]!],
      42: [makeRawVideo('810', '42', 'STAR-810.mp4')],
    }

    const h = createHarness({
      drive: {
        listFiles: async (q) => {
          if (q.type === 4) {
            return { state: true, code: 0, count: 2, offset: q.offset, limit: q.limit, order: 'user_ptime', is_asc: 0, fc_mix: 1, data: q.offset === 0 ? [bgVideos[0]!] : [makeRawVideo('102', '10', 'BG-102.mp4')] }
          }
          const rows = dirFiles[q.cid] ?? []
          return { state: true, code: 0, count: rows.length, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: rows }
        },
      },
    })

    await h.service.init()
    await h.service.configure({ enabled: true, grants: defaultGrants() })
    const cycles: CycleEvent[] = []
    h.service.onCycle(0, (ev) => {
      cycles.push(ev)
    })

    /** 待命状态暂停 */
    const idlePaused = await h.service.pause()
    expect(idlePaused.userPaused).toBe(true)
    expect(idlePaused.active).toBeNull()

    // 恢复 -> 启动全量 -> 读完第 1 页后暂停
    await h.service.resume()
    await h.service.start('full', 'req-full-1', { refresh: 'reuse' })
    await h.service.step() /** 仅读 videoList 第 1 页 (offset 0) */
    const beforePause = (await h.service.getStatus()).status!
    expect(beforePause.active?.listed).toBe(1)

    await h.service.pause()
    const bgListCountAtPause = h.listCalls.filter(c => c.type === 4).length
    const bgLookupCountAtPause = h.lookupCalls.filter(c => c.query.code === 'BG-101').length

    // 暂停期间浏览未入库的新文件 A (STAR-810)
    h.registerContext({
      contextId: 'ctx-A',
      fid: '810',
      parentId: '42',
      source: 'primaryRow',
      authorized: true,
      inActiveFilterScope: true,
    })

    const demand = h.service.openDemand()
    const delivered: DemandResult[] = []
    demand.onResult(res => delivered.push(res))

    const acks = await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [{
        fid: '810',
        contextId: 'ctx-A',
        urgency: 'visible',
        rank: 0,
        parentId: '42',
        entry: { name: 'STAR-810.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true },
      }],
    })

    expect(acks[0]?.paused).toBe(true)
    expect(acks[0]?.state).toBe('accepted')

    await h.service.drain(50)

    // 断言：纯后台新增派发绝对为 0，后台分页/计数/完成信号纹丝不动
    expect(h.listCalls.filter(c => c.type === 4).length).toBe(bgListCountAtPause)
    expect(h.lookupCalls.filter(c => c.query.code === 'BG-101').length).toBe(bgLookupCountAtPause)
    expect(cycles).toHaveLength(0)

    const afterFgStatus = (await h.service.getStatus()).status!
    expect(afterFgStatus.userPaused).toBe(true)
    expect(afterFgStatus.active?.listed).toBe(1)

    /** 断言：A 已自动补录并刮削完成，且立即回传可渲染 ReadItem */
    const aMatched = delivered.find(d => d.item.fid === '810' && d.item.status === 'matched')
    expect(aMatched).toBeDefined()
    expect(aMatched?.item.movie?.title).toBe('影片 STAR-810')
    expect(aMatched?.item.art).toHaveLength(1)

    // 同样验证增量暂停
    await demand.dispose()
    await h.service.resume()
    await h.service.drain(100)
    expect(cycles).toHaveLength(1)

    await h.service.start('delta', 'req-delta-1')
    await h.service.pause()
    const deltaPaused = (await h.service.getStatus()).status!
    expect(deltaPaused.userPaused).toBe(true)
    expect(deltaPaused.active?.mode).toBe('delta')
    const bgBeforeDeltaPauseSteps = h.listCalls.filter(c => c.type === 4).length
    expect(await h.service.step()).toBe(false)
    expect(h.listCalls.filter(c => c.type === 4).length).toBe(bgBeforeDeltaPauseSteps)
  })

  it('v0.8-2: A 可见、B 预读且阻塞 B 与图片时，A 优先提交并立即回传；P1 转 P0 不重复查询', async () => {
    const bLookupGate = createDeferred<ProviderLookupOutcome>()
    const lookupOrder: string[] = []

    const h = createHarness({
      drive: {
        listFiles: async q => ({
          state: true,
          code: 0,
          count: 2,
          offset: q.offset,
          limit: q.limit,
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
          data: [
            makeRawVideo('901', '50', 'AAA-001.mp4'),
            makeRawVideo('902', '50', 'BBB-002.mp4'),
          ],
        }),
      },
      lookup: async (req) => {
        lookupOrder.push(req.query.code ?? '')
        if (req.query.code === 'BBB-002')
          return bLookupGate.promise
        return makeMovieOutcome('立即交付片 A', 'AAA-001')
      },
    })

    await h.service.init()
    await h.service.configure({ enabled: true, grants: defaultGrants() })
    await h.service.pause()

    h.registerContext({ contextId: 'ctx-901', fid: '901', parentId: '50', source: 'primaryRow', authorized: true })
    h.registerContext({ contextId: 'ctx-902', fid: '902', parentId: '50', source: 'primaryRow', authorized: true })

    const demand = h.service.openDemand()
    const results: DemandResult[] = []
    demand.onResult(r => results.push(r))

    await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [
        { fid: '902', contextId: 'ctx-902', urgency: 'prefetch', rank: 0, parentId: '50', entry: { name: 'BBB-002.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } },
        { fid: '901', contextId: 'ctx-901', urgency: 'visible', rank: 0, parentId: '50', entry: { name: 'AAA-001.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } },
      ],
    })

    // 推进直到 A 交付（不放行 B）
    for (let i = 0; i < 15; i++) {
      if (results.some(r => r.item.fid === '901' && r.item.status === 'matched'))
        break
      await h.service.step()
    }

    // A 必须先于 B 查站并立即交付，此时 B 仍被阻塞
    expect(lookupOrder[0]).toBe('AAA-001')
    const aDelivered = results.find(r => r.item.fid === '901' && r.item.status === 'matched')
    expect(aDelivered?.item.movie?.title).toBe('立即交付片 A')

    /** 将 B 从 prefetch (P1) 升级为 visible (P0)，验证不重复发起查询 */
    const promoAcks = await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 2,
      fast: false,
      items: [
        { fid: '901', contextId: 'ctx-901', urgency: 'visible', rank: 0, parentId: '50', entry: { name: 'AAA-001.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } },
        { fid: '902', contextId: 'ctx-902', urgency: 'visible', rank: 1, parentId: '50', entry: { name: 'BBB-002.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } },
      ],
    })
    expect(promoAcks.find(a => a.fid === '901')?.state).toBe('ready')
    expect(promoAcks.find(a => a.fid === '902')?.state).toBe('promoted')

    /** 放行 B 的查站 */
    const bStepPromise = h.service.step()
    bLookupGate.resolve(makeMovieOutcome('后到片 B', 'BBB-002'))
    await bStepPromise
    await h.service.drain(20)

    expect(lookupOrder.filter(c => c === 'BBB-002')).toHaveLength(1)
    expect(results.some(r => r.item.fid === '902' && r.item.status === 'matched')).toBe(true)
    await demand.dispose()
  })

  it('v0.8-3: 后台与两视图共享在途请求后暂停，同一物理请求只发一次，两视图都更新且旧后台不提交', async () => {
    const sharedLookupGate = createDeferred<ProviderLookupOutcome>()
    const lookupStarted = createDeferred<void>()
    const rawVideo = makeRawVideo('301', '30', 'SHARE-301.mp4')

    const h = createHarness({
      drive: {
        listFiles: async q => ({
          state: true,
          code: 0,
          count: 1,
          offset: q.offset,
          limit: q.limit,
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
          data: [rawVideo],
        }),
      },
      lookup: async () => {
        lookupStarted.resolve()
        return sharedLookupGate.promise
      },
    })

    await h.service.init()
    await h.service.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })

    h.registerContext({ contextId: 'ctx-v1', fid: '301', parentId: '30', source: 'primaryRow', authorized: true })
    h.registerContext({ contextId: 'ctx-v2', fid: '301', parentId: '30', source: 'primaryRow', authorized: true })

    // 后台启动，两视图同时订阅该文件
    await h.service.start('full', 'req-share-bg', { refresh: 'reuse' })
    await h.service.step() // videoList read -> T1 写入 301 并入队 identify

    const view1 = h.service.openDemand()
    const view2 = h.service.openDemand()
    const res1: DemandResult[] = []
    const res2: DemandResult[] = []
    view1.onResult(r => res1.push(r))
    view2.onResult(r => res2.push(r))

    const entry = { name: 'SHARE-301.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true }
    await view1.replace({ sessionId: view1.sessionId, viewRev: 1, revision: 1, fast: false, items: [{ fid: '301', contextId: 'ctx-v1', urgency: 'visible', rank: 0, parentId: '30', entry }] })
    await view2.replace({ sessionId: view2.sessionId, viewRev: 1, revision: 1, fast: false, items: [{ fid: '301', contextId: 'ctx-v2', urgency: 'visible', rank: 0, parentId: '30', entry }] })

    /** 逐步推进，直到共享 lookup 发出并停在 sharedLookupGate */
    let inFlightStep: Promise<boolean> | null = null
    for (let i = 0; i < 6; i++) {
      let started = false
      const p = h.service.step()
      const race = await Promise.race([
        p.then(() => 'step-done' as const),
        lookupStarted.promise.then(() => {
          started = true
          return 'lookup-started' as const
        }),
      ])
      if (race === 'lookup-started' || started) {
        inFlightStep = p
        break
      }
    }
    expect(inFlightStep).not.toBeNull()

    // 暂停后台：共享在途不中断，但后台失去提交权
    await h.service.pause()

    // 暂停态下两视图仍保持订阅，前台批次接管并共享同一物理结果
    await view1.replace({ sessionId: view1.sessionId, viewRev: 1, revision: 2, fast: false, items: [{ fid: '301', contextId: 'ctx-v1', urgency: 'visible', rank: 0, parentId: '30', entry }] })

    sharedLookupGate.resolve(makeMovieOutcome('共享命中影片', 'SHARE-301'))
    await inFlightStep!
    await h.service.drain(30)

    // 同一兼容请求只发一次 HTTP/lookup
    expect(h.lookupCalls).toHaveLength(1)
    // 两个仍在订阅的视图均收到更新
    expect(res1.some(r => r.item.movie?.title === '共享命中影片')).toBe(true)
    expect(res2.some(r => r.item.movie?.title === '共享命中影片')).toBe(true)
    /** 后台轮仍为 paused，未因暂停期间的共享结果提前结算 */
    const status = (await h.service.getStatus()).status!
    expect(status.userPaused).toBe(true)
    expect(status.active?.state).toBe('paused')
    expect(status.latest).toBeNull()

    await view1.dispose()
    await view2.dispose()
  })

  it('v0.8-4: 暂停后收到两次同一下载通知且文件恰好可见，自动输入去重待核、单文件可交付、锚点不前移、恢复后复核复用', async () => {
    const rawFile = makeRawVideo('401', '77', 'OFF-401.mp4')
    const h = createHarness({
      drive: {
        listFiles: async q => ({
          state: true,
          code: 0,
          count: 1,
          offset: q.offset,
          limit: q.limit,
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
          data: [rawFile],
        }),
      },
    })

    await h.service.init()
    await h.service.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })
    await h.service.pause()

    /** 收到两次完全相同的离线完成通知 */
    const obs = {
      taskKey: 'hash-off-401',
      evidence: 'observed' as const,
      cid: '77',
      status: 2,
      move: 1,
      landingKind: 'manifest' as const,
      expected: [{ key: '401', fid: '401', version: null, parentId: '77' }],
    }
    await h.service.notifyOfflineObservation(obs)
    await h.service.notifyOfflineObservation(obs)

    const statusAfterDup = (await h.service.getStatus()).status!
    expect(statusAfterDup.pauseAdded).toBe(1)
    expect(statusAfterDup.waitingInputs).toBe(1)

    // 该文件恰好可见 -> 前台独立补录并交付
    h.registerContext({ contextId: 'ctx-401', fid: '401', parentId: '77', source: 'primaryRow', authorized: true })
    const demand = h.service.openDemand()
    const results: DemandResult[] = []
    demand.onResult(r => results.push(r))
    await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [{ fid: '401', contextId: 'ctx-401', urgency: 'visible', rank: 0, parentId: '77', entry: { name: 'OFF-401.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } }],
    })
    await h.service.drain(30)
    expect(results.some(r => r.item.fid === '401' && r.item.status === 'matched')).toBe(true)
    expect(h.lookupCalls).toHaveLength(1)

    /** 离线锚点与任务未在暂停期间被提前结算 */
    const taskBeforeResume = await h.store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', [h.scopeId, 'hash-off-401', 1]))
    expect(taskBeforeResume?.state).toBe('verifying')

    // 继续后台 -> 核对完整成员并复用已提交合规结果（不重复查站！）
    await h.service.resume()
    await h.service.drain(50)
    const taskAfterResume = await h.store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', [h.scopeId, 'hash-off-401', 1]))
    expect(taskAfterResume?.state).toBe('settled')
    expect(h.lookupCalls).toHaveLength(1)
    await demand.dispose()
  })

  it('v0.8-5: 快滑、换号、复用行、撤权与事务失败下均不展示陈旧/未提交数据，重连后可拿到新版本', async () => {
    const h = createHarness()
    await h.service.init()
    await h.service.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })
    await h.service.pause()

    h.registerContext({ contextId: 'ctx-501', fid: '501', parentId: '50', source: 'primaryRow', authorized: true })
    h.registerContext({ contextId: 'ctx-502', fid: '502', parentId: '50', source: 'primaryRow', authorized: true })

    const demand = h.service.openDemand()
    const results: DemandResult[] = []
    demand.onResult(r => results.push(r))

    /** 1. 快滑 fast=true 时，P1 预读不落盘 */
    const fastAcks = await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: true,
      items: [{ fid: '502', contextId: 'ctx-502', urgency: 'prefetch', rank: 0, parentId: '50', entry: { name: 'PRE-502.mp4', sizeBytes: '100', sha1: 'b'.repeat(40), createdRaw: null, updatedRaw: '1', durationSec: 100, videoFlag: true } }],
    })
    expect(fastAcks[0]?.state).toBe('deferred')
    expect(await h.store.transaction(['files'], 'readonly', tx => tx.get('files', [h.scopeId, '502']))).toBeUndefined()

    // 2. 事务写失败（Quota）时原子回滚，不发布未提交的成功结果
    h.store.fault.failNextWriteWith = 'quota'
    await expect(demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 2,
      fast: false,
      items: [{ fid: '501', contextId: 'ctx-501', urgency: 'visible', rank: 0, parentId: '50', entry: { name: 'OK-501.mp4', sizeBytes: '100', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1', durationSec: 100, videoFlag: true } }],
    })).rejects.toThrow()
    expect(results).toHaveLength(0)

    // 3. 恢复存储后正常交付，再测试撤权即遮蔽
    await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 3,
      fast: false,
      items: [{ fid: '501', contextId: 'ctx-501', urgency: 'visible', rank: 0, parentId: '50', entry: { name: 'OK-501.mp4', sizeBytes: '100', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1', durationSec: 100, videoFlag: true } }],
    })
    await h.service.drain(30)
    expect(results.some(r => r.item.fid === '501' && r.item.status === 'matched')).toBe(true)

    // 撤回 JavDB 授权 -> 立即触发受限字段遮蔽
    await h.service.configure({
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
      ],
    })
    const latestAfterRevoke = results[results.length - 1]
    expect(latestAfterRevoke?.item.movie).toBeNull()
    expect(latestAfterRevoke?.item.art).toHaveLength(0)

    // 4. 换号/会话失效 -> 拒读拒发
    h.setEpoch(2)
    h.setSessionValid(false)
    await h.service.invalidateSession('auth')
    const afterAuthFail = await h.service.getMany([{ fid: '501', contextId: 'ctx-501', parentId: '50', entry: null }])
    expect(afterAuthFail.items[0]?.status).toBe('unavailable')
    expect(afterAuthFail.items[0]?.movie).toBeNull()
    await demand.dispose()
  })

  it('v0.8-6: 后台暂停时刷新重启，原视图资格失效、重报需求可执行、继续后同版同强度不重复且强刷不被普通命中吞掉', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createVirtualClock()
    const rawVideo = makeRawVideo('601', '60', 'FORCE-601.mp4')
    const lookupCalls: ProviderLookupRequest[] = []

    const createSvc = (writerId: string) => {
      const contexts = new Map<string, VerifiedRowContext>()
      const svc = createMediaIndexService({
        scopeId: 'scope:reload',
        writerId,
        store,
        clock,
        autoPump: false,
        budget: { quietMs: 0 },
        identity: {
          getScopeId: () => 'scope:reload',
          getEpoch: () => 1,
          isSessionValid: () => true,
          verifyContext: (id, fid) => contexts.get(id)?.fid === fid ? contexts.get(id)! : null,
        },
        drive: {
          listFiles: async q => ({
            state: true,
            code: 0,
            count: 1,
            offset: q.offset,
            limit: q.limit,
            order: 'file_name',
            is_asc: 1,
            fc_mix: 1,
            data: [rawVideo],
          }),
          getFileInfo: async () => ({ state: true, code: 0, data: {} }),
          readNfoBytes: async () => ({ bytes: new Uint8Array() }),
        },
        sources: {
          lookup: async (req) => {
            lookupCalls.push(req)
            return makeMovieOutcome(req.refreshRunId ? '强刷新版' : '普通首版', 'FORCE-601')
          },
        },
      })
      return { svc, contexts }
    }

    /** 第一个实例：启动手动全量强刷后立即暂停 */
    const tab1 = createSvc('writer-1')
    await tab1.svc.init()
    await tab1.svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })
    await tab1.svc.start('full', 'req-force-reload', { refresh: 'force' })
    await tab1.svc.step() // videoList read
    await tab1.svc.pause()
    tab1.svc.dispose()

    // 模拟刷新重启（租约到期由新写者接管）
    clock.advance(40_000)
    const tab2 = createSvc('writer-2')
    const statusAfterReload = await tab2.svc.init()
    expect(statusAfterReload.userPaused).toBe(true) // 刷新不解暂停！

    // 新视图重报可见需求 -> 前台按普通强度先出「普通首版」
    tab2.contexts.set('ctx-601', { contextId: 'ctx-601', scopeId: 'scope:reload', fid: '601', parentId: '60', source: 'primaryRow', authorized: true })
    const demand = tab2.svc.openDemand()
    const delivered: DemandResult[] = []
    demand.onResult(r => delivered.push(r))
    await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [{ fid: '601', contextId: 'ctx-601', urgency: 'visible', rank: 0, parentId: '60', entry: { name: 'FORCE-601.mp4', sizeBytes: '1048576', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1700000100', durationSec: 3600, videoFlag: true } }],
    })
    await tab2.svc.drain(30)
    expect(delivered.some(d => d.item.movie?.title === '普通首版')).toBe(true)
    expect(lookupCalls).toHaveLength(1)

    /** 用户显式继续后台：待执行的强刷绝不能被刚才的普通命中抵消，且双管线完成后发一次 cycle.completed */
    const cycles: CycleEvent[] = []
    tab2.svc.onCycle(0, ev => cycles.push(ev))
    await tab2.svc.resume()
    await tab2.svc.drain(60)

    expect(lookupCalls).toHaveLength(2)
    expect(lookupCalls[1]?.refreshRunId).not.toBeNull()
    expect(cycles).toHaveLength(1)
    expect(cycles[0]?.type).toBe('cycle.completed')
    const finalRead = await tab2.svc.getMany([{ fid: '601', contextId: 'ctx-601', parentId: '60', entry: null }])
    expect(finalRead.items[0]?.movie?.title).toBe('强刷新版')
    await demand.dispose()
    tab2.svc.dispose()
  })

  it('v0.8-7: 冷却与身份异常下前台仍严格遵守限制，展示已有合规内容或等待态，不发起无关查询', async () => {
    let callCount = 0
    const h = createHarness({
      lookup: async () => {
        callCount++
        if (callCount === 1)
          throw Object.assign(new Error('429'), { code: 'rate_limited', status: 429, retryAfterMs: 60_000 })
        return makeMovieOutcome('冷却后命中', 'COOL-701')
      },
    })

    await h.service.init()
    await h.service.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })
    await h.service.pause()

    h.registerContext({ contextId: 'ctx-701', fid: '701', parentId: '70', source: 'primaryRow', authorized: true })
    const demand = h.service.openDemand()
    await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [{ fid: '701', contextId: 'ctx-701', urgency: 'visible', rank: 0, parentId: '70', entry: { name: 'COOL-701.mp4', sizeBytes: '100', sha1: 'a'.repeat(40), createdRaw: null, updatedRaw: '1', durationSec: 100, videoFlag: true } }],
    })

    await h.service.drain(15)
    expect(callCount).toBe(1)

    // 冷却期间再次尝试 step 不会绕过冷却发起第二次请求
    h.clock.advance(10_000)
    expect(await h.service.step()).toBe(false)
    expect(callCount).toBe(1)

    // 冷却到期后自动允许重查并成功
    h.clock.advance(55_000)
    await h.service.drain(20)
    expect(callCount).toBe(2)
    const snap = await h.service.getMany([{ fid: '701', contextId: 'ctx-701', parentId: '70', entry: null }])
    expect(snap.items[0]?.movie?.title).toBe('冷却后命中')
    await demand.dispose()
  })
})
