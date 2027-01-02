import type { AuditRow } from '@115master/media-library'
import type { Ref } from 'vue'
import { ref, watchEffect } from 'vue'

type QueueRow = Pick<AuditRow, 'status' | 'pendingRetry' | 'waitingForSource' | 'retryNotBeforeMs'>

export function matchPending(row: QueueRow, autoResume: boolean, now: number) {
  const manual = row.waitingForSource && !autoResume && (row.retryNotBeforeMs ?? Infinity) <= now
  return row.status === 'pending' || row.pendingRetry || (row.retryNotBeforeMs !== undefined && !manual)
}

/** 自动续配关闭后不会再有队列事件，最近一项到期时只更新本地操作按钮。 */
export function useMatchPending(rows: () => readonly QueueRow[], autoResume: Ref<boolean>) {
  const now = ref(Date.now())
  watchEffect((cleanup) => {
    if (autoResume.value)
      return
    const current = Math.max(now.value, Date.now())
    now.value = current
    let next = Infinity
    for (const row of rows()) {
      if (row.waitingForSource && row.retryNotBeforeMs && row.retryNotBeforeMs > current)
        next = Math.min(next, row.retryNotBeforeMs)
    }
    if (Number.isFinite(next)) {
      const timer = setTimeout(() => now.value = Date.now(), next - current)
      cleanup(() => clearTimeout(timer))
    }
  })
  return (row: QueueRow) => matchPending(row, autoResume.value, now.value)
}
