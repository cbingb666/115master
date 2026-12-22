import type { MediaLibrarySnapshot } from './types.ts'

export type MediaLibraryDisplayState = 'unopened' | 'error' | 'paused' | 'building' | 'ready'

/**
 * 严格按 Codex 第 3 节五态优先级推导影库展示状态：
 * 1. 未开启 -> unopened
 * 2. 需处理（影响整体且自动恢复失败，可盖过暂停） -> error
 * 3. 已暂停（前台加载封面不改此状态） -> paused
 * 4. 构建中（全量扫描中或仍有待处理/待重试项） -> building
 * 5. 已就绪 -> ready
 */
export function deriveMediaLibraryDisplayState(snapshot: MediaLibrarySnapshot): MediaLibraryDisplayState {
  if (!snapshot.enabled)
    return 'unopened'
  if (snapshot.error)
    return 'error'
  if (snapshot.backgroundPaused)
    return 'paused'
  if (
    snapshot.indexPhase === 'scanning_full'
    || snapshot.counts.pending > 0
    || snapshot.counts.pendingRetry > 0
  ) {
    return 'building'
  }
  return 'ready'
}

/**
 * 严格按 Codex 第 4 节进度口径计算整数百分比：
 * - 总量未知或 0 视频返回 undefined
 * - 分子 = processed（含 matched + unmatched + failed），分母 = totalFiles
 * - 未全部收尾（仍有 pending / pendingRetry / 全量扫描中）时最高 99%，全部收尾后为 100%
 */
export function computeMediaLibraryPercent(snapshot: MediaLibrarySnapshot): number | undefined {
  if (!snapshot.totalKnown || snapshot.counts.totalFiles <= 0)
    return undefined
  const raw = Math.floor((snapshot.counts.processed / snapshot.counts.totalFiles) * 100)
  const clamped = Math.max(0, Math.min(100, raw))
  const unfinished = snapshot.indexPhase === 'scanning_full'
    || snapshot.counts.pending > 0
    || snapshot.counts.pendingRetry > 0
  return unfinished ? Math.min(99, clamped) : clamped
}
