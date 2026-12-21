import type { ResourceRecord } from './types.ts'

export const FAIRNESS_FLOOR_INTERVAL = 9
export const DEFAULT_P1_MAX_WAIT_MS = 5_000

export type EffectivePriority = 0 | 1 | 2 | 3

export interface SchedulableWorkItem {
  id: string
  lane: 'index' | 'scrape'
  /** 基础持久优先级（2 定向 / 3 常规） */
  basePriority: 2 | 3
  /** 动态推导的有效优先级（含可见 P0、预读 P1 及最小依赖继承） */
  effectivePriority: EffectivePriority
  /** 仅当该工作归属前台批次、有活跃前台需求或为活跃前台最小依赖链时为 true */
  foregroundEligible: boolean
  /** 若由某个前台会话触发，用于同级跨会话公平轮转 */
  sessionId: string | null
  /** 会话内顺序（0 最先） */
  rank: number
  /** 等待起点（上次获得服务或入队时刻） */
  queuedAt: number
  /** 自身最早可执行时刻 */
  readyAt: number
  /** 所需共享限流资源域 */
  resourceIds: readonly string[]
}

export interface ScheduleDecisionInput {
  now: number
  backgroundPaused: boolean
  candidates: readonly SchedulableWorkItem[]
  resources: ReadonlyMap<string, ResourceRecord>
  /** 全局主资源已派发总数（含 P2，持久化于 resources.sent） */
  totalDispatches: number
  /** 用于 P0/P1 跨会话公平轮转的会话顺序表 */
  sessionTurnOrder: readonly string[]
  p1MaxWaitMs?: number
}

export interface ScheduleDecision {
  selected: SchedulableWorkItem | null
  reason: 'empty' | 'paused' | 'cooldown' | 'fairness-floor' | 'p1-aging' | 'priority'
  nextReadyAt: number | null
}

function getResourceReadyAt(
  resourceIds: readonly string[],
  resources: ReadonlyMap<string, ResourceRecord>,
): number {
  let maxReady = 0
  for (const id of resourceIds) {
    const rec = resources.get(id)
    if (rec && rec.readyAt > maxReady)
      maxReady = rec.readyAt
  }
  return maxReady
}

function compareForegroundSamePriority(
  a: SchedulableWorkItem,
  b: SchedulableWorkItem,
  sessionTurnOrder: readonly string[],
): number {
  if (a.sessionId !== b.sessionId) {
    const indexA = a.sessionId ? sessionTurnOrder.indexOf(a.sessionId) : -1
    const indexB = b.sessionId ? sessionTurnOrder.indexOf(b.sessionId) : -1
    const normA = indexA === -1 ? Number.MAX_SAFE_INTEGER : indexA
    const normB = indexB === -1 ? Number.MAX_SAFE_INTEGER : indexB
    if (normA !== normB)
      return normA - normB
  }
  if (a.rank !== b.rank)
    return a.rank - b.rank
  if (a.queuedAt !== b.queuedAt)
    return a.queuedAt - b.queuedAt
  return a.id.localeCompare(b.id)
}

function compareByAge(a: SchedulableWorkItem, b: SchedulableWorkItem): number {
  if (a.queuedAt !== b.queuedAt)
    return a.queuedAt - b.queuedAt
  if (a.effectivePriority !== b.effectivePriority)
    return a.effectivePriority - b.effectivePriority
  return a.id.localeCompare(b.id)
}

/**
 * 统一准入与公平调度选择器：
 * 1. 后台暂停时严格屏蔽所有纯后台工作（纯后台派发绝对为 0），仅放行已获前台资格的项；
 * 2. 严格遵守每个资源域冷却 readyAt（跨资源取最大值），永不绕过限流；
 * 3. 后台可运行时，每第 9 次派发（`totalDispatches % 9 === 8`）为最老等待的后台 P3（无 P3 时为 P2）保底，
 *    覆盖持续 P0 与持续 P2 压力，确保 120 次派发中保底 13 次；
 * 4. P0 持续时若稳定 P1 等待超龄，给予一次轮转机会；
 * 5. 其余按 P0 > P1 > P2 > P3，P0/P1 内跨会话轮转 + rank 排序。
 */
export function selectNextWorkItem(input: ScheduleDecisionInput): ScheduleDecision {
  const {
    now,
    backgroundPaused,
    candidates,
    resources,
    totalDispatches,
    sessionTurnOrder,
    p1MaxWaitMs = DEFAULT_P1_MAX_WAIT_MS,
  } = input

  if (!candidates.length)
    return { selected: null, reason: 'empty', nextReadyAt: null }

  const eligible = backgroundPaused
    ? candidates.filter(item => item.foregroundEligible)
    : candidates

  if (!eligible.length)
    return { selected: null, reason: 'paused', nextReadyAt: null }

  const runnable: SchedulableWorkItem[] = []
  let earliestBlocked: number | null = null

  for (const item of eligible) {
    const resReady = getResourceReadyAt(item.resourceIds, resources)
    const effectiveReady = Math.max(item.readyAt, resReady)
    if (effectiveReady <= now) {
      runnable.push(item)
    }
    else if (earliestBlocked === null || effectiveReady < earliestBlocked) {
      earliestBlocked = effectiveReady
    }
  }

  if (!runnable.length)
    return { selected: null, reason: 'cooldown', nextReadyAt: earliestBlocked }

  /** 后台保底：仅在后台可运行时计算；每第 9 次派发（0-based 第 8, 17, 26...）给最老等待的 P3，其次 P2 */
  const isFairnessTurn = !backgroundPaused && (totalDispatches % FAIRNESS_FLOOR_INTERVAL === FAIRNESS_FLOOR_INTERVAL - 1)
  if (isFairnessTurn) {
    const p3 = runnable.filter(item => item.effectivePriority === 3)
    if (p3.length > 0) {
      p3.sort(compareByAge)
      return { selected: p3[0]!, reason: 'fairness-floor', nextReadyAt: null }
    }
    const p2 = runnable.filter(item => item.effectivePriority === 2)
    if (p2.length > 0) {
      p2.sort(compareByAge)
      return { selected: p2[0]!, reason: 'fairness-floor', nextReadyAt: null }
    }
  }

  const p0 = runnable.filter(item => item.effectivePriority === 0)
  const p1 = runnable.filter(item => item.effectivePriority === 1)

  // P0 持续时轮转等待超龄的稳定 P1（前提是当前并非只有 P1）
  if (p0.length > 0 && p1.length > 0) {
    const agedP1 = p1.filter(item => now - item.queuedAt >= p1MaxWaitMs)
    if (agedP1.length > 0) {
      agedP1.sort((a, b) => compareForegroundSamePriority(a, b, sessionTurnOrder))
      return { selected: agedP1[0]!, reason: 'p1-aging', nextReadyAt: null }
    }
  }

  if (p0.length > 0) {
    p0.sort((a, b) => compareForegroundSamePriority(a, b, sessionTurnOrder))
    return { selected: p0[0]!, reason: 'priority', nextReadyAt: null }
  }

  if (p1.length > 0) {
    p1.sort((a, b) => compareForegroundSamePriority(a, b, sessionTurnOrder))
    return { selected: p1[0]!, reason: 'priority', nextReadyAt: null }
  }

  const p2 = runnable.filter(item => item.effectivePriority === 2)
  if (p2.length > 0) {
    p2.sort(compareByAge)
    return { selected: p2[0]!, reason: 'priority', nextReadyAt: null }
  }

  const p3 = runnable.filter(item => item.effectivePriority === 3)
  p3.sort(compareByAge)
  return { selected: p3[0]!, reason: 'priority', nextReadyAt: null }
}

/** 将本次被服务的会话移至轮转队尾，实现同级跨会话公平轮转。 */
export function rotateSessionOrder(order: string[], servedSessionId: string | null): string[] {
  if (!servedSessionId)
    return order
  const next = order.filter(id => id !== servedSessionId)
  next.push(servedSessionId)
  return next
}
