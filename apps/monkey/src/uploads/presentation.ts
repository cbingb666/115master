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

export interface UploadSummary {
  total: number
  bytes: number
  speed: number
  percent: number
  count: number
  completed: number
  folderCount: number
  completedFolders: number
  pending: number
  failed: number
  issues: number
  seconds: number | undefined
}

export const active = (task: UploadTask) => ['queued', 'preparing', 'hashing', 'uploading', 'registering'].includes(task.status)
export const attention = (task: UploadTask) => ['failed', 'needs-file', 'needs-permission'].includes(task.status)
export const finished = (task: UploadTask) => ['completed', 'cancelled'].includes(task.status)

export function matchUploadTab(tab: UploadTabId, task: UploadTask) {
  if (tab === 'active')
    return !finished(task) && task.status !== 'failed'
  return task.status === tab
}

/** 单批任务在某状态页下的可见项与计数：有文件时以文件为单位，纯目录批按文件夹计。 */
export function selectBatchTab(batchItems: readonly UploadTask[], tab: UploadTabId) {
  const matched = batchItems.filter(task => matchUploadTab(tab, task))
  if (!matched.length)
    return { items: [] as UploadTask[], count: 0 }
  const hasFiles = batchItems.some(task => !task.directory)
  const files = matched.filter(task => !task.directory)
  if (tab === 'completed' && hasFiles && !files.length)
    return { items: [] as UploadTask[], count: 0 }
  return {
    items: matched,
    count: files.length > 0 ? files.length : matched.length,
  }
}

export function countUploadTab(tasks: readonly UploadTask[], tab: UploadTabId) {
  const batches = new Map<string, UploadTask[]>()
  for (const task of tasks) {
    const list = batches.get(task.batch)
    if (list)
      list.push(task)
    else
      batches.set(task.batch, [task])
  }
  let total = 0
  for (const items of batches.values())
    total += selectBatchTab(items, tab).count
  return total
}

function countActivePending(tasks: readonly UploadTask[]) {
  const batches = new Map<string, { files: number, folders: number }>()
  for (const task of tasks) {
    if (!active(task))
      continue
    const entry = batches.get(task.batch) ?? { files: 0, folders: 0 }
    if (task.directory)
      entry.folders++
    else
      entry.files++
    batches.set(task.batch, entry)
  }
  let total = 0
  for (const entry of batches.values())
    total += entry.files > 0 ? entry.files : entry.folders
  return total
}

export function current(tasks: readonly UploadTask[]) {
  const unfinishedBatches = new Set(tasks.filter(task => !finished(task)).map(task => task.batch))
  return tasks.filter(task => unfinishedBatches.has(task.batch))
}

export function summarize(tasks: readonly UploadTask[]): UploadSummary {
  const files = tasks.filter(task => !task.directory && task.status !== 'cancelled')
  const folders = tasks.filter(task => task.directory && task.status !== 'cancelled')
  const total = files.reduce((sum, task) => sum + task.size, 0)
  const bytes = files.reduce((sum, task) => sum + Math.min(task.size, task.completed), 0)
  const speed = files.filter(task => task.status === 'uploading').reduce((sum, task) => sum + task.speed, 0)
  const stable = files.some(task => task.status === 'uploading' && (task.samples ?? 0) >= 2)
  const remaining = files.filter(active).reduce((sum, task) => sum + Math.max(0, task.size - task.completed), 0)
  const completed = files.filter(task => task.status === 'completed').length
  const completedFolders = folders.filter(task => task.status === 'completed').length
  const percent = total
    ? Math.floor(bytes / total * 100)
    : files.length
      ? Math.floor(completed / files.length * 100)
      : folders.length
        ? Math.floor(completedFolders / folders.length * 100)
        : tasks.length && tasks.every(task => task.status === 'completed') ? 100 : 0
  return {
    total,
    bytes,
    speed,
    percent,
    count: files.length,
    completed,
    folderCount: folders.length,
    completedFolders,
    pending: countActivePending(tasks),
    failed: countUploadTab(tasks, 'failed'),
    issues: tasks.filter(attention).length,
    seconds: stable && speed > 0 ? Math.ceil(remaining / speed) : undefined,
  }
}

export function defaultUploadTab(tasks: readonly UploadTask[]): UploadTabId {
  if (tasks.some(active))
    return 'active'
  if (countUploadTab(tasks, 'failed') > 0)
    return 'failed'
  if (countUploadTab(tasks, 'active') > 0)
    return 'active'
  if (countUploadTab(tasks, 'completed') > 0)
    return 'completed'
  if (countUploadTab(tasks, 'cancelled') > 0)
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

export function formatBatchProgress(summary: UploadSummary) {
  const parts: string[] = []
  if (summary.count > 0) {
    parts.push(`已完成 ${summary.completed}/${summary.count} 个文件`)
    if (summary.completed === summary.count && summary.folderCount > summary.completedFolders)
      parts.push(`${summary.completedFolders}/${summary.folderCount} 个文件夹`)
  }
  else if (summary.folderCount > 0) {
    parts.push(`已完成 ${summary.completedFolders}/${summary.folderCount} 个文件夹`)
  }
  if (summary.issues > 0)
    parts.push(`待处理 ${summary.issues}`)
  return parts.join(' · ') || undefined
}

export function formatBatchItemsSummary(items: readonly UploadTask[]) {
  const files = items.filter(task => !task.directory).length
  const folders = items.filter(task => task.directory).length
  const parts: string[] = []
  if (files > 0)
    parts.push(`${files} 个文件`)
  if (folders > 0)
    parts.push(`${folders} 个文件夹`)
  return parts.join('，') || undefined
}

export function describeBatchStatus(allItems: readonly UploadTask[]): BatchStatusSummary {
  const hasFiles = allItems.some(task => !task.directory)
  const units = hasFiles ? allItems.filter(task => !task.directory) : allItems
  const unitLabel = hasFiles ? '个文件' : '个文件夹'
  const failedDirs = hasFiles ? allItems.filter(task => task.directory && task.status === 'failed').length : 0
  const hasFailed = allItems.some(task => task.status === 'failed')
  const hasCancelled = allItems.some(task => task.status === 'cancelled')
  const completed = units.filter(task => task.status === 'completed').length
  const failed = units.filter(task => task.status === 'failed').length
  const cancelled = units.filter(task => task.status === 'cancelled').length
  const paused = units.filter(task => task.status === 'paused').length
  const issues = units.filter(attention).length + (hasFiles ? allItems.filter(task => task.directory && attention(task)).length : 0)
  const activeTotal = units.filter(task => task.status !== 'cancelled').length || units.length
  const summary = summarize(allItems)
  const remainingFolders = hasFiles && completed === activeTotal && summary.folderCount > summary.completedFolders
    ? ` · ${summary.completedFolders}/${summary.folderCount} 个文件夹`
    : ''
  const progressBase = `已完成 ${completed}/${activeTotal} ${unitLabel}${remainingFolders}`

  if (allItems.some(active)) {
    const issuePart = failed > 0 && failedDirs > 0
      ? `，失败 ${failed} 个文件、${failedDirs} 个文件夹`
      : failed > 0
        ? `，失败 ${failed} ${unitLabel}`
        : failedDirs > 0
          ? `，失败 ${failedDirs} 个文件夹`
          : issues > 0
            ? `，待处理 ${issues} 项`
            : ''
    return { label: hasFiles ? '上传中' : '创建中', tone: 'primary', detail: `${progressBase}${issuePart}` }
  }
  if (allItems.some(task => task.status === 'needs-permission')) {
    return {
      label: '等待授权',
      tone: 'warning',
      detail: `${progressBase}${issues ? `，待处理 ${issues} 项` : ''}`,
    }
  }
  if (allItems.some(task => task.status === 'needs-file')) {
    return {
      label: '本地来源不可用',
      tone: 'warning',
      detail: `${progressBase}${issues ? `，待处理 ${issues} 项` : ''}`,
    }
  }
  if (allItems.some(task => task.status === 'paused')) {
    const detail = hasFailed
      ? [
          completed > 0 ? `成功 ${completed} ${unitLabel}` : '',
          failed > 0 ? `失败 ${failed} ${unitLabel}` : '',
          failedDirs > 0 ? `失败 ${failedDirs} 个文件夹` : '',
          paused > 0 ? `已暂停 ${paused} ${unitLabel}` : '',
        ].filter(Boolean).join('，')
      : progressBase
    return { label: '已暂停', tone: 'neutral', detail }
  }
  if (units.length > 0 && units.every(task => task.status === 'completed') && !hasFailed && !hasCancelled)
    return { label: '已完成', tone: 'success' }
  if (units.length > 0 && units.every(task => task.status === 'failed')) {
    const detail = failedDirs > 0
      ? `失败 ${failed} ${unitLabel}，${failedDirs} 个文件夹`
      : `失败 ${failed} ${unitLabel}`
    return { label: '全部失败', tone: 'error', detail }
  }
  if (units.length > 0 && units.every(task => task.status === 'cancelled') && !hasFailed)
    return { label: '已取消', tone: 'neutral' }
  if (hasFailed) {
    const detail = [
      completed > 0 ? `成功 ${completed} ${unitLabel}` : '',
      failed > 0 ? `失败 ${failed} ${unitLabel}` : '',
      failedDirs > 0 ? `失败 ${failedDirs} 个文件夹` : '',
      cancelled > 0 ? `已取消 ${cancelled} ${unitLabel}` : '',
    ].filter(Boolean).join('，')
    return { label: '部分失败', tone: 'error', detail }
  }
  if (completed > 0 && (cancelled > 0 || hasCancelled)) {
    const detail = cancelled > 0
      ? `成功 ${completed} ${unitLabel}，已取消 ${cancelled} ${unitLabel}`
      : `成功 ${completed} ${unitLabel}，部分目录已取消`
    return { label: '部分完成', tone: 'neutral', detail }
  }
  return { label: '已取消', tone: 'neutral' }
}
