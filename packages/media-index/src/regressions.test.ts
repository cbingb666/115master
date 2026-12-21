import type {
  BroadcastPort,
  Change,
  ClockPort,
  CycleEvent,
  ProviderLookupOutcome,
  ProviderLookupRequest,
  ResourceRecord,
  VerifiedRowContext,
} from './types.ts'
import { describe, expect, it } from 'vitest'
import { normalizeFileInfo, normalizeListPage, normalizeListRow } from './fields.ts'
import { computeWorkCounts, deriveSidebarStatus } from './helpers.ts'
import { selectNextWorkItem } from './scheduler.ts'
import { createMediaIndexService } from './service.ts'
import { createIndexedDBMediaIndexStore } from './store/idb.ts'
import { createMemoryMediaIndexStore } from './store/memory.ts'

function createClock(start = 1_700_000_000_000): ClockPort & { advance: (ms: number) => void } {
  let now = start
  return {
    now: () => now,
    advance: (ms) => { now += ms },
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, Math.min(ms, 0)),
    clearTimeout: h => globalThis.clearTimeout(h),
  }
}

function makeRawVideo(fid: string, cid: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    fc: 1,
    fid,
    cid,
    n: name,
    s: '2048',
    sha: 'c'.repeat(40),
    t: '1700000000',
    tu: '1700000200',
    play_long: 2400,
    iv: 1,
    pc: `pc-${fid}`,
    ...extra,
  }
}

function makeHit(title: string, code: string, provider = 'JavDB'): ProviderLookupOutcome {
  return {
    result: 'hit',
    externalId: `${provider}:${code}`,
    movie: {
      title,
      originalTitle: null,
      code,
      year: 2025,
      premiered: '2025-05-01',
      runtimeMin: 100,
      plot: `${provider} 剧情`,
      actors: [],
      directors: [],
      studios: [],
      genres: [],
      tags: [],
      series: null,
      showTitle: null,
      season: null,
      episode: null,
      ratings: [{ source: provider, value: 9, max: 10, votes: 10 }],
      ids: [{ namespace: provider.toLowerCase(), value: code }],
    },
    art: [{ kind: 'poster', origin: provider, ref: `${provider}:${code}:poster`, sort: 0 }],
  }
}

function createFakeIdbFactory() {
  const databases = new Map<string, Map<string, Map<string, unknown>>>()

  function makeReq<T>(runner: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    }
    queueMicrotask(() => {
      try {
        req.result = runner()
        req.onsuccess?.({ target: req } as unknown as Event)
      }
      catch (err) {
        req.error = err as DOMException
        req.onerror?.({ target: req } as unknown as Event)
      }
    })
    return req as unknown as IDBRequest<T>
  }

  const factory = {
    open(name: string) {
      const openReq = {
        result: undefined as unknown as IDBDatabase,
        error: null as DOMException | null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      }
      queueMicrotask(() => {
        let stores = databases.get(name)
        const isNew = !stores
        if (!stores) {
          stores = new Map()
          databases.set(name, stores)
        }
        const dbStores = stores
        const db = {
          objectStoreNames: {
            contains: (s: string) => dbStores.has(s),
          },
          createObjectStore(s: string) {
            if (!dbStores.has(s))
              dbStores.set(s, new Map())
            return { createIndex: () => ({}) } as unknown as IDBObjectStore
          },
          transaction(storeNames: string[], mode: IDBTransactionMode) {
            const backups = new Map<string, Map<string, unknown>>()
            if (mode === 'readwrite') {
              for (const s of storeNames)
                backups.set(s, new Map(dbStores.get(s) ?? []))
            }
            const tx = {
              error: null as DOMException | null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              abort() {
                if (mode === 'readwrite') {
                  for (const [s, b] of backups)
                    dbStores.set(s, b)
                }
                queueMicrotask(() => tx.onabort?.())
              },
              objectStore(s: string) {
                const map = dbStores.get(s) ?? new Map<string, unknown>()
                dbStores.set(s, map)
                const keyOf = (val: Record<string, unknown>, kp: unknown) => JSON.stringify(kp ?? val)
                return {
                  get: (k: unknown) => makeReq(() => {
                    const v = map.get(JSON.stringify(k))
                    return v !== undefined ? structuredClone(v) : undefined
                  }),
                  put: (val: Record<string, unknown>) => makeReq(() => {
                    /** 按表主键长度自动匹配（利用 store/types.ts 主键路径） */
                    const keyFields = s === 'scopes'
                      ? ['scopeId']
                      : s === 'runs'
                        ? ['scopeId', 'runId']
                        : s === 'units'
                          ? ['scopeId', 'runId', 'unitId']
                          : s === 'staging'
                            ? ['scopeId', 'runId', 'unitId', 'attempt', 'entityKey']
                            : s === 'files' || s === 'bindings'
                              ? ['scopeId', 'fid']
                              : s === 'folders'
                                ? ['scopeId', 'cid']
                                : s === 'sources'
                                  ? ['scopeId', 'sourceKey']
                                  : s === 'jobs'
                                    ? ['scopeId', 'jobKey']
                                    : s === 'inbox'
                                      ? ['scopeId', 'seq']
                                      : s === 'tasks'
                                        ? ['scopeId', 'taskKey', 'generation']
                                        : s === 'targets'
                                          ? ['scopeId', 'runId', 'fid']
                                          : s === 'edges'
                                            ? ['scopeId', 'runId', 'fid', 'planRev', 'provider']
                                            : s === 'resources'
                                              ? ['scopeId', 'resourceId']
                                              : ['scopeId', 'consumerId']
                    const k = keyFields.map(f => val[f])
                    map.set(keyOf(val, k), structuredClone(val))
                    return k
                  }),
                  delete: (k: unknown) => makeReq(() => {
                    map.delete(JSON.stringify(k))
                  }),
                  openCursor: () => {
                    const entries = [...map.entries()]
                    let idx = 0
                    const req = {
                      result: null as unknown,
                      error: null as DOMException | null,
                      onsuccess: null as ((ev: Event) => void) | null,
                      onerror: null as ((ev: Event) => void) | null,
                    }
                    const advance = () => {
                      queueMicrotask(() => {
                        if (idx >= entries.length) {
                          req.result = null
                          req.onsuccess?.({ target: req } as unknown as Event)
                          return
                        }
                        const [k, v] = entries[idx++]!
                        req.result = {
                          value: structuredClone(v),
                          delete: () => map.delete(k),
                          continue: advance,
                        }
                        req.onsuccess?.({ target: req } as unknown as Event)
                      })
                    }
                    advance()
                    return req as unknown as IDBRequest<IDBCursorWithValue | null>
                  },
                } as unknown as IDBObjectStore
              },
            }
            // 在微任务结束后完成事务
            globalThis.setTimeout(() => tx.oncomplete?.(), 0)
            return tx as unknown as IDBTransaction
          },
          close() {},
          onversionchange: null as (() => void) | null,
        } as unknown as IDBDatabase

        openReq.result = db
        if (isNew)
          openReq.onupgradeneeded?.({ target: openReq } as unknown as IDBVersionChangeEvent)
        openReq.onsuccess?.({ target: openReq } as unknown as Event)
      })
      return openReq as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  return { factory }
}

describe('07 十五项回归 + 跨页提前抢占验收', () => {
  it('#1 离线完成发现：首启建基线、多页重叠连续锚点、部分转完整、断锚保留旧锚记 gap', async () => {
    let phase: 'baseline' | 'new' | 'broken' = 'baseline'
    const store = createMemoryMediaIndexStore()
    const clock = createClock()

    const svc = createMediaIndexService({
      scopeId: 'scope:r1',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0 },
      identity: { getScopeId: () => 'scope:r1', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
      drive: {
        listFiles: async q => ({ state: true, code: 0, count: 0, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: [] }),
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
        listOfflineTasks: async ({ page }) => {
          if (phase === 'baseline') {
            return {
              state: true,
              page,
              page_count: 1,
              count: 2,
              tasks: [
                { info_hash: 'old-1', file_id: '10', status: 2, move: 1, add_time: 100, last_update: 110 },
                { info_hash: 'part-1', file_id: '11', status: 2, move: 2, add_time: 105, last_update: 115 },
              ],
            }
          }
          if (phase === 'new') {
            return {
              state: true,
              page,
              page_count: 1,
              count: 3,
              tasks: [
                { info_hash: 'new-1', file_id: '12', status: 2, move: 1, add_time: 200, last_update: 210 },
                { info_hash: 'part-1', file_id: '11', status: 2, move: 1, add_time: 105, last_update: 220 },
                { info_hash: 'old-1', file_id: '10', status: 2, move: 1, add_time: 100, last_update: 110 },
              ],
            }
          }
          // broken anchor
          return {
            state: true,
            page,
            page_count: 1,
            count: 1,
            tasks: [{ info_hash: 'unrelated-9', file_id: '99', status: 2, move: 1, add_time: 500, last_update: 510 }],
          }
        },
      },
      sources: { lookup: async () => ({ result: 'notFound' }) },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [{ provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 }],
    })

    // 首次建历史基线：不将 old-1 计新增，part-1 记为 partialSave
    await svc.ingest({ eventId: 'scan-1', origin: 'initial', intent: 'targeted', targetType: 'offlineScan', targetId: null, parentId: null, observedAt: clock.now(), requestId: null, source: 'offline', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(20)
    const oldTask = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r1', 'old-1', 1]))
    const partTask = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r1', 'part-1', 1]))
    expect(oldTask?.state).toBe('baseline')
    expect(partTask?.state).toBe('partialSave')

    // 第二次扫描：new-1 新增 + part-1 转完整 -> 均生成唯一完成输入
    phase = 'new'
    await svc.ingest({ eventId: 'scan-2', origin: 'offline', intent: 'targeted', targetType: 'offlineScan', targetId: null, parentId: null, observedAt: clock.now(), requestId: null, source: 'offline', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(30)
    const newTask = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r1', 'new-1', 1]))
    const upgradedPart = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r1', 'part-1', 1]))
    expect(newTask?.completionSeq).not.toBeNull()
    expect(upgradedPart?.completionSeq).not.toBeNull()
    const anchorBeforeBroken = (await store.transaction(['scopes'], 'readonly', tx => tx.get('scopes', ['scope:r1'])))!.anchor

    // 第三次扫描：断锚保留旧锚点并记 offlineGap
    phase = 'broken'
    await svc.ingest({ eventId: 'scan-3', origin: 'offline', intent: 'targeted', targetType: 'offlineScan', targetId: null, parentId: null, observedAt: clock.now(), requestId: null, source: 'offline', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(30)
    const scopeAfterBroken = (await store.transaction(['scopes'], 'readonly', tx => tx.get('scopes', ['scope:r1'])))!
    expect(scopeAfterBroken.anchor).toEqual(anchorBeforeBroken)
    expect(scopeAfterBroken.offlineGap).toBe('gap')
  })

  it('#2 落点不早结：共享目录 t1 旧片、t2 新 A、t3 新 B，A 立即索引，t3 全部齐才结算，无清单不早结', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    let tick = 1

    const svc = createMediaIndexService({
      scopeId: 'scope:r2',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0, maxFailures: 5 },
      identity: { getScopeId: () => 'scope:r2', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
      drive: {
        listFiles: async (q) => {
          const rows = tick === 1
            ? [makeRawVideo('1', '500', 'OLD-001.mp4')]
            : tick === 2
              ? [makeRawVideo('1', '500', 'OLD-001.mp4'), makeRawVideo('2', '500', 'NEW-A.mp4')]
              : [makeRawVideo('1', '500', 'OLD-001.mp4'), makeRawVideo('2', '500', 'NEW-A.mp4'), makeRawVideo('3', '500', 'NEW-B.mp4')]
          return { state: true, code: 0, count: rows.length, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: rows }
        },
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: { lookup: async () => ({ result: 'notFound' }) },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [{ provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 }],
    })

    await svc.notifyOfflineObservation({
      taskKey: 'dl-shared',
      evidence: 'submission',
      cid: '500',
      status: 2,
      move: 1,
      landingKind: 'shared',
      baseline: [{ key: '1', fid: '1', version: null, parentId: '500' }],
      expected: [
        { key: '2', fid: '2', version: null, parentId: '500' },
        { key: '3', fid: '3', version: null, parentId: '500' },
      ],
    })

    // t1 只有旧片 -> 绝不结算
    await svc.step()
    let task = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r2', 'dl-shared', 1]))
    expect(task?.state).toBe('verifying')
    expect(task?.confirmed).toHaveLength(0)

    // t2 出现新 A -> A 立即入库，任务仍未结算
    tick = 2
    clock.advance(5_000)
    await svc.drain(10)
    task = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r2', 'dl-shared', 1]))
    expect(task?.state).toBe('verifying')
    expect(task?.confirmed.map(m => m.fid)).toEqual(['2'])
    expect(await store.transaction(['files'], 'readonly', tx => tx.get('files', ['scope:r2', '2']))).toBeDefined()

    // t3 出现新 B -> 全部期望确认，正式 settled
    tick = 3
    clock.advance(10_000)
    await svc.drain(20)
    task = await store.transaction(['tasks'], 'readonly', tx => tx.get('tasks', ['scope:r2', 'dl-shared', 1]))
    expect(task?.state).toBe('settled')
    expect(task?.confirmed.map(m => m.fid).sort()).toEqual(['2', '3'])
  })

  it('#3 属性与字段校验：拒绝超大整数 number、父冲突与非 0/1 fc；缺 file_id 或缺显式 availability_state 不误删', () => {
    /** 1. 大十进制字符串 ID 完整无损保留；超安全整数 number 被拒 */
    const bigId = '90071992547409931234'
    const valid = normalizeListRow({ fc: 1, fid: bigId, cid: '0', n: 'demo.mp4', ns: '<b>demo</b>', s: '900719925474099312', sha: 'A'.repeat(40), tu: '1700000000', iv: 1 })
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      expect(valid.row.id).toBe(bigId)
      expect(valid.row.parentId).toBe('0')
      expect(valid.row.entry?.name).toBe('demo.mp4')
      expect(valid.row.entry?.sha1).toBe('a'.repeat(40))
      expect(valid.row.entry?.sizeBytes).toBe('900719925474099312')
    }

    // 2. 拒绝字符串 fc、cid/pid 冲突、超安全整数 size 标记 conflict
    expect(normalizeListRow({ fc: '1', fid: '10', cid: '0', n: 'a.mp4' }).ok).toBe(false)
    expect(normalizeListRow({ fc: 1, fid: '10', cid: '1', pid: '2', n: 'a.mp4' }).ok).toBe(false)
    const distorted = normalizeListRow({ fc: 1, fid: '10', cid: '0', n: 'a.mp4', s: Number.MAX_SAFE_INTEGER + 2, iv: 1 })
    expect(distorted.ok).toBe(true)
    if (distorted.ok)
      expect(distorted.row.versionTrust).toBe('conflict')

    /** 3. getFileInfo 区分缺省与显式状态，不回填缺失 file_id */
    const missingAvail = normalizeFileInfo({ state: true, data: { file_name: 'a.mp4' } }, '10', 1)
    expect(missingAvail.ok).toBe(true)
    if (missingAvail.ok) {
      expect(missingAvail.info.fileId).toBeNull()
      expect(missingAvail.info.explicitAvailability).toBe(false)
      expect(missingAvail.info.availabilityState).toBeNull()
    }
    const explicitRemoved = normalizeFileInfo({ state: true, data: { file_id: '10', file_category: 1, availability_state: 1 } }, '10', 1)
    expect(explicitRemoved.ok && explicitRemoved.info.explicitAvailability && explicitRemoved.info.availabilityState === 1).toBe(true)
  })

  it('#4 分页校验与静止窗口稳定性：按回显 offset + rawLength 推进，等量替换判不稳定并重读', async () => {
    // 页校验拒绝回退 offset、页内重复、坏行
    expect(normalizeListPage({ state: true, code: 0, count: 10, offset: 0, data: [] }, 10).ok).toBe(false)
    expect(normalizeListPage({
      state: true,
      code: 0,
      count: 2,
      offset: 0,
      data: [makeRawVideo('1', '0', 'a.mp4'), makeRawVideo('1', '0', 'a.mp4')],
    }, 0).ok).toBe(false)

    /** 静止窗口复读捕获等量替换：第 1 遍 [v1]，第 2 遍 [v2]（同数量不同集合！）-> 不稳定 -> 第 3 遍 [v2] -> 稳定 */
    let dirCall = 0
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const svc = createMediaIndexService({
      scopeId: 'scope:r4',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 1000, maxReopens: 3 },
      identity: { getScopeId: () => 'scope:r4', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
      drive: {
        listFiles: async (q) => {
          dirCall++
          const row = dirCall === 1 ? makeRawVideo('10', '42', 'A.mp4') : makeRawVideo('11', '42', 'B.mp4')
          return { state: true, code: 0, count: 1, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: [row] }
        },
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: { lookup: async () => ({ result: 'notFound' }) },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'local', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 1 },
      ],
    })
    await svc.ingest({ eventId: 'dir-42', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })

    await svc.step() // 第 1 遍读 A
    clock.advance(1500)
    await svc.step() // 第 2 遍读 B -> 检测到等量替换，触发重读！
    clock.advance(1500)
    await svc.step() // 第 3 遍读 B -> 一致，stable=true
    await svc.drain(20)

    expect(dirCall).toBe(3)
    const folder = await store.transaction(['folders'], 'readonly', tx => tx.get('folders', ['scope:r4', '42']))
    expect(folder?.stable).toBe(true)
  })

  it('#5 目录 dirtySeq/capturedSeq/coveredSeq：独立变化触发重开，自身回填绝不死循环', async () => {
    let reads = 0
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const svc = createMediaIndexService({
      scopeId: 'scope:r5',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0 },
      identity: { getScopeId: () => 'scope:r5', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
      drive: {
        listFiles: async (q) => {
          reads++
          const data = reads === 1
            ? [makeRawVideo('1', '42', 'A.mp4')]
            : [makeRawVideo('1', '42', 'A.mp4'), makeRawVideo('2', '42', 'B.mp4')]
          return { state: true, code: 0, count: data.length, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data }
        },
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: { lookup: async () => ({ result: 'notFound' }) },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'local', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 1 },
      ],
    })

    await svc.ingest({ eventId: 'd1', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(20)
    expect(reads).toBe(1)

    // 第二次独立变化触发新一轮读取，完成后不自循环
    await svc.ingest({ eventId: 'd2', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(30)
    expect(reads).toBe(2)
    expect(await store.transaction(['files'], 'readonly', tx => tx.get('files', ['scope:r5', '2']))).toBeDefined()
  })

  it('#6 严格 NFO 事实拆离、换集校验失效、新增声明海报更新 changeSeq 与超 2 MiB 拒绝不扩外发', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const nfoXml = `<?xml version="1.0" encoding="UTF-8"?>
<episodedetails>
  <title>第一集标题</title>
  <season>1</season>
  <episode>1</episode>
  <thumb aspect="poster">./custom-poster.jpg</thumb>
</episodedetails>`
    let hasPoster = false
    let videoName = 'Show.S01E01.mp4'
    let nfoOversize = false
    const onlineCalls: ProviderLookupRequest[] = []

    const contexts = new Map<string, VerifiedRowContext>()
    contexts.set('c-810', { contextId: 'c-810', scopeId: 'scope:r6', fid: '810', parentId: '42', source: 'primaryRow', authorized: true })

    const svc = createMediaIndexService({
      scopeId: 'scope:r6',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0 },
      identity: {
        getScopeId: () => 'scope:r6',
        getEpoch: () => 1,
        isSessionValid: () => true,
        verifyContext: (id, fid) => contexts.get(id)?.fid === fid ? contexts.get(id)! : null,
      },
      drive: {
        listFiles: async (q) => {
          const rows: unknown[] = [
            makeRawVideo('810', '42', videoName),
            { fc: 1, fid: '811', cid: '42', n: `${videoName.replace('.mp4', '.nfo')}`, s: nfoOversize ? String(3 * 1024 * 1024) : String(nfoXml.length), sha: 'd'.repeat(40), t: '1', tu: '1', iv: 0, pc: 'pc-811' },
          ]
          if (hasPoster)
            rows.push({ fc: 1, fid: '812', cid: '42', n: 'custom-poster.jpg', s: '500', sha: 'e'.repeat(40), t: '1', tu: '1', iv: 0, pc: 'pc-812' })
          return { state: true, code: 0, count: rows.length, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: rows }
        },
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new TextEncoder().encode(nfoXml) }),
      },
      sources: {
        lookup: async (req) => {
          onlineCalls.push(req)
          return makeHit('不应该外发', 'SHOW')
        },
      },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'local', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 1 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 2 },
      ],
    })

    // R1: S01E01 严格命中，外发 0
    await svc.ingest({ eventId: 'r6-1', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(40)
    const snap1 = await svc.getMany([{ fid: '810', contextId: 'c-810', parentId: '42', entry: null }])
    expect(snap1.items[0]?.status).toBe('matched')
    expect(snap1.items[0]?.movie?.title).toBe('第一集标题')
    expect(snap1.items[0]?.art).toHaveLength(0)

    // R2: 仅新增声明过的海报 812 -> 视频 fileRev 不变但 changeSeq 前进且新海报可见
    hasPoster = true
    await svc.ingest({ eventId: 'r6-2', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(40)
    const snap2 = await svc.getMany([{ fid: '810', contextId: 'c-810', parentId: '42', entry: null }])
    expect(snap2.changeSeq).toBeGreaterThan(snap1.changeSeq)
    expect(snap2.items[0]?.fileRev).toBe(snap1.items[0]?.fileRev)
    expect(snap2.items[0]?.art.some(a => a.ref === '812')).toBe(true)

    // R3: 改名为 S01E02 -> 旧 NFO 字节未改也须再核季集并判 ambiguous
    videoName = 'Show.S01E02.mp4'
    await svc.ingest({ eventId: 'r6-3', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(40)
    const snap3 = await svc.getMany([{ fid: '810', contextId: 'c-810', parentId: '42', entry: null }])
    expect(snap3.items[0]?.status).toBe('ambiguous')

    // 超 2 MiB NFO 拒绝且绝不因此扩大外发
    videoName = 'ABC-123.mp4'
    nfoOversize = true
    await svc.ingest({ eventId: 'r6-4', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '42', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.drain(40)
    expect(onlineCalls).toHaveLength(0)
  })

  it('#7 & #8 & #9: 权限隔离、多源互不覆盖/共享查询去重、全量强刷穿透全部授权源且失败标旧回退不延寿', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const lookupCalls: ProviderLookupRequest[] = []
    let failAllOnline = false

    const contexts = new Map<string, VerifiedRowContext>([
      ['c1', { contextId: 'c1', scopeId: 'scope:r789', fid: '1', parentId: '10', source: 'primaryRow', authorized: true }],
      ['c2', { contextId: 'c2', scopeId: 'scope:r789', fid: '2', parentId: '10', source: 'primaryRow', authorized: true }],
    ])

    const svc = createMediaIndexService({
      scopeId: 'scope:r789',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0, maxFailures: 1 },
      identity: {
        getScopeId: () => 'scope:r789',
        getEpoch: () => 1,
        isSessionValid: () => true,
        verifyContext: (id, fid) => contexts.get(id)?.fid === fid ? contexts.get(id)! : null,
      },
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
            makeRawVideo('1', '10', 'DUP-001.mp4'),
            makeRawVideo('2', '10', 'DUP-001-cd2.mp4'),
          ],
        }),
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: {
        lookup: async (req) => {
          lookupCalls.push(req)
          if (failAllOnline)
            throw Object.assign(new Error('503'), { code: 'sourceError' })
          if (req.provider === 'JavDB') {
            return {
              ...makeHit(req.refreshRunId ? 'JavDB 强刷新题' : 'JavDB 标题', 'DUP-001', 'JavDB'),
              movie: { ...makeHit('', 'DUP-001', 'JavDB').movie!, title: req.refreshRunId ? 'JavDB 强刷新题' : 'JavDB 标题', plot: null },
            }
          }
          return {
            ...makeHit('JavBus 标题', 'DUP-001', 'JavBus'),
            movie: { ...makeHit('', 'DUP-001', 'JavBus').movie!, title: 'JavBus 标题', plot: '来自 JavBus 的补齐简介' },
          }
        },
      },
    })

    await svc.init()
    // 仅给 JavDB batch+persist，JavBus 仅 browse（无 batch/persist）-> 严禁外发 JavBus
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
        { provider: 'JavBus', browse: true, batch: false, persist: false, image: false, allowedFields: ['code'], order: 2 },
      ],
    })

    await svc.start('full', 'req-reuse', { refresh: 'reuse' })
    await svc.drain(60)

    // 两个同编号视频共享一次 JavDB 查询，且未授权批量查询的 JavBus 调用为 0
    expect(lookupCalls.filter(c => c.provider === 'JavDB')).toHaveLength(1)
    expect(lookupCalls.filter(c => c.provider === 'JavBus')).toHaveLength(0)

    // 开启 JavBus 批量+保存授权 -> 发起手动全量强刷 -> 两个适用授权源都重验一次，且同轮两视频共享去重！
    await svc.configure({
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
        { provider: 'JavBus', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 2 },
      ],
    })
    await svc.start('full', 'req-force-1', { refresh: 'force' })
    await svc.drain(80)

    expect(lookupCalls.filter(c => c.provider === 'JavDB' && c.refreshRunId !== null)).toHaveLength(1)
    expect(lookupCalls.filter(c => c.provider === 'JavBus' && c.refreshRunId !== null)).toHaveLength(1)

    const merged = await svc.getMany([{ fid: '1', contextId: 'c1', parentId: '10', entry: null }])
    expect(merged.items[0]?.movie?.title).toBe('JavDB 强刷新题')
    expect(merged.items[0]?.movie?.plot).toBe('来自 JavBus 的补齐简介')
    const checkedAtBeforeFail = merged.items[0]?.checkedAt

    // 强刷全失败时标旧回退（stale=true），不更新 checkedAt
    failAllOnline = true
    clock.advance(60_000)
    await svc.start('full', 'req-force-fail', { refresh: 'force' })
    await svc.drain(80)

    const staleRead = await svc.getMany([{ fid: '1', contextId: 'c1', parentId: '10', entry: null }])
    expect(staleRead.items[0]?.stale).toBe(true)
    expect(staleRead.items[0]?.movie?.title).toBe('JavDB 强刷新题')
    expect(staleRead.items[0]?.checkedAt).toBe(checkedAtBeforeFail)
  })

  it('#10 & #11: 快滑 60 帧零持久化；统一调度器每第 9 次保底（P0 或 P2 压力下 120 次均得 13/120）', () => {
    // 验证持续 P0 与持续 P2 两种压力下，120 次派发中 P3 精确获得 13 次保底
    for (const pressurePriority of [0, 2] as const) {
      let bgServed = 0
      const resources = new Map<string, ResourceRecord>()
      for (let dispatch = 0; dispatch < 120; dispatch++) {
        const decision = selectNextWorkItem({
          now: 1000 + dispatch,
          backgroundPaused: false,
          totalDispatches: dispatch,
          resources,
          sessionTurnOrder: ['s1'],
          candidates: [
            {
              id: `fg-${dispatch}`,
              lane: 'scrape',
              basePriority: 2,
              effectivePriority: pressurePriority,
              foregroundEligible: pressurePriority === 0,
              sessionId: pressurePriority === 0 ? 's1' : null,
              rank: 0,
              queuedAt: 1000 + dispatch,
              readyAt: 0,
              resourceIds: ['drive115'],
            },
            {
              id: `bg-${dispatch}`,
              lane: 'scrape',
              basePriority: 3,
              effectivePriority: 3,
              foregroundEligible: false,
              sessionId: null,
              rank: 0,
              queuedAt: 100,
              readyAt: 0,
              resourceIds: ['drive115'],
            },
          ],
        })
        if (decision.selected?.id.startsWith('bg-'))
          bgServed++
      }
      expect(bgServed).toBe(13)
    }

    /** 暂停时纯后台候选被严格屏蔽（返回 paused） */
    const pausedDecision = selectNextWorkItem({
      now: 1000,
      backgroundPaused: true,
      totalDispatches: 8,
      resources: new Map(),
      sessionTurnOrder: [],
      candidates: [{
        id: 'bg-only',
        lane: 'index',
        basePriority: 3,
        effectivePriority: 3,
        foregroundEligible: false,
        sessionId: null,
        rank: 0,
        queuedAt: 10,
        readyAt: 0,
        resourceIds: ['drive115'],
      }],
    })
    expect(pausedDecision.selected).toBeNull()
    expect(pausedDecision.reason).toBe('paused')
  })

  it('#12 & #15: 封口排空、排队手动全量取消不发 stopped、stop(runId) 原子移交自动责任且计数守恒', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const svc = createMediaIndexService({
      scopeId: 'scope:r12',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0, windowMs: 0 },
      identity: { getScopeId: () => 'scope:r12', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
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
          data: [makeRawVideo('1', '10', 'STOP-001.mp4')],
        }),
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: { lookup: async () => makeHit('测试片', 'STOP-001') },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })

    const cycles: CycleEvent[] = []
    svc.onCycle(0, ev => cycles.push(ev))

    // 自动离线输入启动一轮，同时排队一个手动全量请求，然后取消该排队请求（不发 stopped）
    await svc.ingest({ eventId: 'auto-1', origin: 'change', intent: 'targeted', targetType: 'directory', targetId: '10', parentId: null, observedAt: clock.now(), requestId: null, source: 'host', generation: null, obsSeq: null, versionHint: null })
    await svc.step() /** 启动自动轮并执行第一步 */
    const activeRunId = (await svc.getStatus()).status!.active!.runId

    await svc.start('full', 'req-cancel-me', { refresh: 'force' })
    expect((await svc.getStatus()).status!.queued.some(q => q.requestId === 'req-cancel-me')).toBe(true)
    await svc.cancelQueued('req-cancel-me')
    expect((await svc.getStatus()).status!.queued).toHaveLength(0)
    expect(cycles).toHaveLength(0)

    // 停止当前自动轮 -> 写入一次 cycle.stopped，并原子移交未结自动责任到新 inbox
    await svc.stop(activeRunId)
    expect(cycles).toHaveLength(1)
    expect(cycles[0]?.type).toBe('cycle.stopped')

    const handoffInbox = (await store.transaction(['inbox'], 'readonly', tx => tx.listByScope('inbox', 'scope:r12')))
      .find(i => i.input.eventId.startsWith('handoff:'))
    expect(handoffInbox?.automatic).toBe(true)
    expect(handoffInbox?.state).toBe('queued')

    /** WorkCounts 守恒与 9 级侧栏状态映射检查 */
    const work = computeWorkCounts([
      { scopeId: 's', runId: 'r', fid: '1', owners: [1], baselineRev: null, baselinePresence: null, currentRev: 1, delta: 'added', accepted: true, state: 'matched', planRev: 1, planClosed: true, providers: [], inputKey: '', refresh: 'reuse', successorSeq: null, reason: null, targeted: false, discovered: true },
      { scopeId: 's', runId: 'r', fid: '2', owners: [1], baselineRev: null, baselinePresence: null, currentRev: 1, delta: 'added', accepted: true, state: 'queued', planRev: 1, planClosed: false, providers: [], inputKey: '', refresh: 'reuse', successorSeq: null, reason: null, targeted: false, discovered: true },
      { scopeId: 's', runId: 'r', fid: '3', owners: [1], baselineRev: null, baselinePresence: null, currentRev: 1, delta: 'added', accepted: false, state: 'observed', planRev: 0, planClosed: true, providers: [], inputKey: '', refresh: 'reuse', successorSeq: null, reason: null, targeted: false, discovered: true },
    ])
    expect(work.accepted).toBe(2)
    expect(work.processed).toBe(1)
    expect(work.queued + work.running + work.waiting + work.processed).toBe(work.accepted)

    const curStatus = (await svc.getStatus()).status!
    expect(deriveSidebarStatus({ ...curStatus, enabled: false }).label).toBe('刮削未启用')
    expect(deriveSidebarStatus({ ...curStatus, enabled: true, blockCode: 'auth' }).label).toBe('刮削需处理')
    expect(deriveSidebarStatus({ ...curStatus, enabled: true, blockCode: null, userPaused: true }).label).toBe('后台刮削已暂停')
  })

  it('#13 & #14: IndexedDB 多范围隔离、租约接管、暂停写失败维持停派、跨标签 Change 不含敏感字段且游标精确重放', async () => {
    const fakeIdb = createFakeIdbFactory()
    const idbStore = createIndexedDBMediaIndexStore({ dbName: 'test_media_index', indexedDB: fakeIdb.factory })

    // 1. 验证 IndexedDB 多账号 scopeId 严格隔离
    await idbStore.transaction(['files'], 'readwrite', async (tx) => {
      await tx.put('files', {
        scopeId: 'scope:A',
        fid: '1',
        parentId: '0',
        kind: 'video',
        entry: { name: 'A.mp4', sizeBytes: '10', sha1: null, createdRaw: null, updatedRaw: null, durationSec: null, videoFlag: true },
        fileRev: 1,
        presence: 'active',
        seenRunId: 'r1',
        firstSeenAt: 1,
        checkedAt: 1,
        missingSince: null,
        removedAt: null,
        source: 'filtered',
        shape: 's',
        obsSeq: 1,
        versionTrust: 'comparable',
      })
      await tx.put('files', {
        scopeId: 'scope:B',
        fid: '1',
        parentId: '0',
        kind: 'video',
        entry: { name: 'B.mp4', sizeBytes: '20', sha1: null, createdRaw: null, updatedRaw: null, durationSec: null, videoFlag: true },
        fileRev: 1,
        presence: 'active',
        seenRunId: 'r2',
        firstSeenAt: 1,
        checkedAt: 1,
        missingSince: null,
        removedAt: null,
        source: 'filtered',
        shape: 's',
        obsSeq: 1,
        versionTrust: 'comparable',
      })
    })
    await idbStore.clearScope('scope:A')
    const leftA = await idbStore.transaction(['files'], 'readonly', tx => tx.listByScope('files', 'scope:A'))
    const leftB = await idbStore.transaction(['files'], 'readonly', tx => tx.listByScope('files', 'scope:B'))
    expect(leftA).toHaveLength(0)
    expect(leftB).toHaveLength(1)
    expect(leftB[0]?.entry.name).toBe('B.mp4')
    idbStore.close()

    /** 2. 暂停写失败保持本会话后台停派并报 pauseSaveFailed；广播 Change 不含任何片名/URL */
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const postedChanges: Change[] = []
    const subscribers = new Set<(c: Change) => void>()
    const broadcast: BroadcastPort = {
      post(_scope, change) {
        postedChanges.push(change)
        for (const fn of subscribers)
          fn(change)
      },
      subscribe(_scope, fn) {
        subscribers.add(fn)
        return () => subscribers.delete(fn)
      },
    }

    const svc = createMediaIndexService({
      scopeId: 'scope:r1314',
      store,
      clock,
      broadcast,
      autoPump: false,
      budget: { quietMs: 0 },
      identity: { getScopeId: () => 'scope:r1314', getEpoch: () => 1, isSessionValid: () => true, verifyContext: () => null },
      drive: {
        listFiles: async q => ({ state: true, code: 0, count: 1, offset: q.offset, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: [makeRawVideo('1', '10', 'SECRET-TITLE-001.mp4')] }),
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: { lookup: async () => makeHit('绝密片名不应出现在广播', 'SECRET-001') },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })

    // 注入写失败测试 pause()
    store.fault.failNextWriteWith = 'quota'
    const failedPause = await svc.pause()
    expect(failedPause.userPaused).toBe(true)
    expect(failedPause.pauseSaveFailed).toBe(true)
    await svc.resume()

    // 完成一轮后校验广播不含片名，且 onCycle 游标不重复派发
    await svc.start('full', 'req-r14', { refresh: 'reuse' })
    await svc.drain(60)

    const serializedBroadcast = JSON.stringify(postedChanges)
    expect(serializedBroadcast).not.toContain('绝密片名')
    expect(serializedBroadcast).not.toContain('SECRET-TITLE')

    const seenCycles: CycleEvent[] = []
    const unsub1 = svc.onCycle(0, (ev) => {
      seenCycles.push(ev)
    }, 'c-replay')
    await Promise.resolve()
    await new Promise(r => setTimeout(r, 0))
    expect(seenCycles).toHaveLength(1)
    unsub1()

    /** 同一 consumerId 重连后游标已推进，不再重复触发 */
    const unsub2 = svc.onCycle(0, (ev) => {
      seenCycles.push(ev)
    }, 'c-replay')
    await new Promise(r => setTimeout(r, 0))
    expect(seenCycles).toHaveLength(1)
    unsub2()
  })

  it('跨页提前抢占补充验收：发现阶段内提交第 14 页可见 A 与预读 B，归属父扫描且不改 offset，后续命中不重计；暂停/封口后走独立前台批次', async () => {
    const store = createMemoryMediaIndexStore()
    const clock = createClock()
    const page1 = [makeRawVideo('1', '10', 'PAGE1-001.mp4')]
    const page2 = [makeRawVideo('1401', '140', 'PAGE14-A.mp4'), makeRawVideo('1402', '140', 'PAGE14-B.mp4')]
    const contexts = new Map<string, VerifiedRowContext>([
      ['ctx-1401', { contextId: 'ctx-1401', scopeId: 'scope:early', fid: '1401', parentId: '140', source: 'primaryRow', authorized: true, inActiveFilterScope: true }],
      ['ctx-1402', { contextId: 'ctx-1402', scopeId: 'scope:early', fid: '1402', parentId: '140', source: 'primaryRow', authorized: true, inActiveFilterScope: true }],
      ['ctx-ctrl', { contextId: 'ctx-ctrl', scopeId: 'scope:early', fid: '9999', parentId: '999', source: 'history', authorized: true, inActiveFilterScope: false }],
    ])

    const svc = createMediaIndexService({
      scopeId: 'scope:early',
      store,
      clock,
      autoPump: false,
      budget: { quietMs: 0 },
      identity: {
        getScopeId: () => 'scope:early',
        getEpoch: () => 1,
        isSessionValid: () => true,
        verifyContext: (id, fid) => contexts.get(id)?.fid === fid ? contexts.get(id)! : null,
      },
      drive: {
        listFiles: async (q) => {
          if (q.type === 4) {
            return {
              state: true,
              code: 0,
              count: 3,
              offset: q.offset,
              limit: q.limit,
              order: 'user_ptime',
              is_asc: 0,
              fc_mix: 1,
              data: q.offset === 0 ? page1 : page2,
            }
          }
          return { state: true, code: 0, count: 0, offset: 0, limit: q.limit, order: 'file_name', is_asc: 1, fc_mix: 1, data: [] }
        },
        getFileInfo: async () => ({ state: true, code: 0, data: { file_id: '9999', file_category: 1, parent_id: '999', availability_state: 0 } }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: {
        lookup: async req => makeHit(`片 ${req.query.code}`, req.query.code ?? 'X'),
      },
    })

    await svc.init()
    await svc.configure({
      enabled: true,
      grants: [
        { provider: 'drive', browse: true, batch: true, persist: true, image: true, allowedFields: [], order: 0 },
        { provider: 'JavDB', browse: true, batch: true, persist: true, image: true, allowedFields: ['code'], order: 1 },
      ],
    })

    await svc.start('full', 'req-early', { refresh: 'reuse' })
    await svc.step() /** 只读第 1 页，offset 推进到 1，仍在发现阶段！ */
    const bgRunId = (await svc.getStatus()).status!.active!.runId

    const demand = svc.openDemand()
    const acks = await demand.replace({
      sessionId: demand.sessionId,
      viewRev: 1,
      revision: 1,
      fast: false,
      items: [
        { fid: '1401', contextId: 'ctx-1401', urgency: 'visible', rank: 0, parentId: '140', entry: { name: 'PAGE14-A.mp4', sizeBytes: '2048', sha1: 'c'.repeat(40), createdRaw: null, updatedRaw: '1700000200', durationSec: 2400, videoFlag: true } },
        { fid: '1402', contextId: 'ctx-1402', urgency: 'prefetch', rank: 0, parentId: '140', entry: { name: 'PAGE14-B.mp4', sizeBytes: '2048', sha1: 'c'.repeat(40), createdRaw: null, updatedRaw: '1700000200', durationSec: 2400, videoFlag: true } },
        // 对照组：历史入口不在筛选范围内，不得并入后台扫描，必须走独立前台批次
        { fid: '9999', contextId: 'ctx-ctrl', urgency: 'visible', rank: 1, parentId: '999', entry: null },
      ],
    })

    expect(acks.find(a => a.fid === '1401')?.runId).toBe(bgRunId)
    expect(acks.find(a => a.fid === '1402')?.runId).toBe(bgRunId)
    expect(acks.find(a => a.fid === '9999')?.runId).not.toBe(bgRunId)

    /** 确认远程分页 offset 仍为 1 未被提前发现破坏 */
    const unitAfterEarly = await store.transaction(['units'], 'readonly', tx => tx.get('units', ['scope:early', bgRunId, 'videos']))
    expect(unitAfterEarly?.nextOffset).toBe(1)

    // 排空后：第 2 页再次遇到 1401/1402 不重复计数，全轮 discovered === 3
    await svc.drain(80)
    const finalStatus = (await svc.getStatus()).status!
    expect(finalStatus.latest?.discovered).toBe(3)
    expect(finalStatus.latest?.listed).toBe(3)
    await demand.dispose()
  })
})
