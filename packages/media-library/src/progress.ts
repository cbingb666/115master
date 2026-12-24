import type { MediaLibrarySnapshot } from './types.ts'

export type MediaLibraryDisplayState = 'unopened' | 'error' | 'paused' | 'building' | 'retrying' | 'ready'

/**
 * 六态优先级推导影库展示状态：
 * 1. 未开启 -> unopened
 * 2. 需处理（影响整体且自动恢复失败，可盖过暂停） -> error
 * 3. 已暂停（前台加载封面不改此状态） -> paused
 * 4. 构建中（同步中或仍有待处理/待重刮项） -> building
 * 5. 等待自动重试（首轮与普通待处理已收尾，仅剩退避/冷却中的失败项） -> retrying
 * 6. 已就绪（无任何后台重试） -> ready
 */
export function deriveMediaLibraryDisplayState(snapshot: MediaLibrarySnapshot): MediaLibraryDisplayState {
  if (!snapshot.enabled)
    return 'unopened'
  if (snapshot.error)
    return 'error'
  if (snapshot.backgroundPaused)
    return 'paused'
  if (
    snapshot.syncing
    || snapshot.counts.pending > 0
    || snapshot.counts.pendingRetry > 0
  ) {
    return 'building'
  }
  if (snapshot.counts.retrying > 0)
    return 'retrying'
  return 'ready'
}

/**
 * 进度百分比计算：
 * - 总量未知或无在库视频返回 undefined
 * - 分子 = processed（matched + unmatched + failed），分母优先使用冻结的 progressTotal，缺省回退 presentFiles
 * - 未全部收尾（同步中 / pending / pendingRetry）时最高 99%，全部收尾后为 100%
 */
export function computeMediaLibraryPercent(snapshot: MediaLibrarySnapshot): number | undefined {
  const denominator = snapshot.progressTotal ?? snapshot.counts.presentFiles
  if (!snapshot.totalKnown || denominator <= 0)
    return undefined
  const raw = Math.floor((snapshot.counts.processed / denominator) * 100)
  const clamped = Math.max(0, Math.min(100, raw))
  const unfinished = snapshot.syncing
    || snapshot.counts.pending > 0
    || snapshot.counts.pendingRetry > 0
  return unfinished ? Math.min(99, clamped) : clamped
}
