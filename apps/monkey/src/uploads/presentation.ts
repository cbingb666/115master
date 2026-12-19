import type { UploadTask } from './queue'

export interface UploadFeedback {
  id: number
  type: 'success' | 'error'
  message: string
}

export type UploadTabId = 'active' | 'completed' | 'failed' | 'cancelled'
export type BatchStatusTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral'

export interface BatchStatusSummary {
  label: string
  tone: BatchStatusTone
  detail?: string
}

const validTime = (value?: number): value is number => typeof value === 'number' && Number.isFinite(value)

export function compareTimeDesc(a?: number, b?: number) {
  if (validTime(a) && validTime(b))
    return b - a
  if (validTime(a))
    return -1
  if (validTime(b))
    return 1
  return 0
}

export function compareCreatedAtDesc(a: { createdAt?: number, order: number }, b: { createdAt?: number, order: number }) {
  return compareTimeDesc(a.createdAt, b.createdAt) || b.order - a.order
}

export const active = (task: UploadTask) => ['queued', 'preparing', 'hashing', 'uploading', 'registering'].includes(task.status)
export const attention = (task: UploadTask) => ['failed', 'needs-file', 'needs-permission'].includes(task.status)
export const finished = (task: UploadTask) => ['completed', 'cancelled'].includes(task.status)
export function current(tasks: readonly UploadTask[]) {
  const unfinishedBatches = new Set(tasks.filter(task => !finished(task)).map(task => task.batch))
  return tasks.filter(task => unfinishedBatches.has(task.batch))
}
export function summarize(tasks: readonly UploadTask[]) {
  const files = tasks.filter(task => !task.directory && task.status !== 'cancelled')
  const total = files.reduce((sum, task) => sum + task.size, 0)
  const bytes = files.reduce((sum, task) => sum + Math.min(task.size, task.completed), 0)
  const speed = files.filter(task => task.status === 'uploading').reduce((sum, task) => sum + task.speed, 0)
  const stable = files.some(task => task.status === 'uploading' && (task.samples ?? 0) >= 2)
  const remaining = files.filter(active).reduce((sum, task) => sum + Math.max(0, task.size - task.completed), 0)
  return { total, bytes, speed, percent: total ? Math.floor(bytes / total * 100) : tasks.length && tasks.every(task => task.status === 'completed') ? 100 : 0, count: files.length, completed: files.filter(task => task.status === 'completed').length, pending: tasks.filter(active).length, failed: tasks.filter(task => task.status === 'failed').length, issues: tasks.filter(attention).length, seconds: stable && speed > 0 ? Math.ceil(remaining / speed) : undefined }
}

export function defaultUploadTab(tasks: readonly UploadTask[]): UploadTabId {
  if (tasks.some(active))
    return 'active'
  if (tasks.some(task => task.status === 'failed'))
    return 'failed'
  if (tasks.some(task => !finished(task) && task.status !== 'failed'))
    return 'active'
  if (tasks.some(task => task.status === 'completed'))
    return 'completed'
  if (tasks.some(task => task.status === 'cancelled'))
    return 'cancelled'
  return 'active'
}

export function batchTitle(items: readonly UploadTask[]): string {
  const names = [...new Set(items.map(task => task.path.split('/')[0]))]
  if (names.length <= 1)
    return names[0] ?? ''
  return `${names[0]} 等 ${names.length} 项`
}

export function formatUploadBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count)
}

export function describeBatchStatus(allItems: readonly UploadTask[]): BatchStatusSummary {
  const units = allItems.some(task => !task.directory)
    ? allItems.filter(task => !task.directory)
    : allItems
  const hasFailed = allItems.some(task => task.status === 'failed')
  const completed = units.filter(task => task.status === 'completed').length
  const failed = units.filter(task => task.status === 'failed').length
    || (hasFailed ? allItems.filter(task => task.status === 'failed').length : 0)
  const cancelled = units.filter(task => task.status === 'cancelled').length
  const paused = units.filter(task => task.status === 'paused').length
  const issues = units.filter(attention).length || allItems.filter(attention).length
  const activeTotal = units.filter(task => task.status !== 'cancelled').length || units.length

  if (allItems.some(active)) {
    const issuePart = failed ? `，失败 ${failed} 项` : issues ? `，待处理 ${issues} 项` : ''
    return { label: '上传中', tone: 'primary', detail: `已完成 ${completed}/${activeTotal}${issuePart}` }
  }
  if (allItems.some(task => task.status === 'needs-permission')) {
    return {
      label: '等待授权',
      tone: 'warning',
      detail: `已完成 ${completed}/${activeTotal}${issues ? `，待处理 ${issues} 项` : ''}`,
    }
  }
  if (allItems.some(task => task.status === 'needs-file')) {
    return {
      label: '本地来源不可用',
      tone: 'warning',
      detail: `已完成 ${completed}/${activeTotal}${issues ? `，待处理 ${issues} 项` : ''}`,
    }
  }
  if (allItems.some(task => task.status === 'paused')) {
    const detail = failed > 0
      ? [
          completed > 0 ? `成功 ${completed} 项` : '',
          `失败 ${failed} 项`,
          paused > 0 ? `已暂停 ${paused} 项` : '',
        ].filter(Boolean).join('，')
      : `已完成 ${completed}/${activeTotal}`
    return { label: '已暂停', tone: 'neutral', detail }
  }
  if (units.length > 0 && units.every(task => task.status === 'completed') && !hasFailed)
    return { label: '已完成', tone: 'success' }
  if (units.length > 0 && units.every(task => task.status === 'failed'))
    return { label: '全部失败', tone: 'error', detail: `失败 ${failed} 项` }
  if (units.length > 0 && units.every(task => task.status === 'cancelled') && !hasFailed)
    return { label: '已取消', tone: 'neutral' }
  if (hasFailed) {
    const detail = [
      completed > 0 ? `成功 ${completed} 项` : '',
      failed > 0 ? `失败 ${failed} 项` : '',
      cancelled > 0 ? `已取消 ${cancelled} 项` : '',
    ].filter(Boolean).join('，')
    return { label: '部分失败', tone: 'error', detail }
  }
  if (completed > 0 && cancelled > 0)
    return { label: '部分完成', tone: 'neutral', detail: `成功 ${completed} 项，已取消 ${cancelled} 项` }
  return { label: '已取消', tone: 'neutral' }
}
