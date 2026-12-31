import type { SourceId } from '@115master/file-index'
import type { MediaRecordRow } from '@115master/media-library'
import type { IdbMediaLibraryStore } from '@115master/media-library/idb'
import { needsJavDbRating } from '@115master/media-library/idb'
import { lookupJavDetailSource } from '@/adapters/movieSource/service'

/** 仅在打开旧片详情时补查。成功但没有评分也会写入检查标记，失败只暂缓下一次访问。 */
export function createJavDbRatingRepair(store: Pick<IdbMediaLibraryStore, 'getVersionGroups' | 'completeJavDbRating'>, sourceId: SourceId) {
  const lifetime = new AbortController()
  const retryAfter = new Map<string, number>()

  async function run(record: MediaRecordRow, signal: AbortSignal) {
    if (!needsJavDbRating(record))
      return false
    const key = record.mediaKey
    const active = AbortSignal.any([signal, lifetime.signal])
    async function repair() {
      active.throwIfAborted()
      const [group] = await store.getVersionGroups(sourceId, [key])
      const current = group?.record
      if (!current?.ids.javCode || !needsJavDbRating(current) || !group.versions.some(item => item.matchedSource === 'JavDB'))
        return false
      active.throwIfAborted()
      const now = Date.now()
      for (const [id, until] of retryAfter) {
        if (until <= now)
          retryAfter.delete(id)
      }
      if (retryAfter.has(key))
        return false
      retryAfter.set(key, now + 60_000)
      try {
        const budget = AbortSignal.any([active, AbortSignal.timeout(8000)])
        const result = await lookupJavDetailSource('JavDB', current.ids.javCode, 2, budget)
        budget.throwIfAborted()
        if (!result || !await store.completeJavDbRating(current, result, active))
          return false
        retryAfter.delete(key)
        return true
      }
      finally {
        if (active.aborted)
          retryAfter.delete(key)
      }
    }
    try {
      const locks = navigator.locks
      return await (locks ? locks.request(`115master:rating:${sourceId}:${key}`, { signal: active }, repair) : repair())
    }
    catch {
      // 取消、来源冷却和断网都不改变已有匹配状态。
      return false
    }
  }

  return { run, dispose: () => lifetime.abort() }
}
