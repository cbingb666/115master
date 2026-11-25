import type { UploadTask } from './queue'

export interface UploadFeedback {
  id: number
  type: 'success' | 'error'
  message: string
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
/** 保留未结束批次中的成功项，排除完整结束的历史批次。 */
export function current(tasks: readonly UploadTask[]) {
  const batches = new Set(tasks.filter(task => !finished(task)).map(task => task.batch))
  return tasks.filter(task => batches.has(task.batch))
}
export function summarize(tasks: readonly UploadTask[]) {
  const files = tasks.filter(task => !task.directory && task.status !== 'cancelled')
  const total = files.reduce((sum, task) => sum + task.size, 0)
  const bytes = files.reduce((sum, task) => sum + Math.min(task.size, task.completed), 0)
  const speed = files.filter(task => task.status === 'uploading').reduce((sum, task) => sum + task.speed, 0)
  const stable = files.some(task => task.status === 'uploading' && (task.samples ?? 0) >= 2)
  const remaining = files.filter(active).reduce((sum, task) => sum + Math.max(0, task.size - task.completed), 0)
  return { total, bytes, speed, percent: total ? Math.floor(bytes / total * 100) : tasks.length && tasks.every(task => task.status === 'completed') ? 100 : 0, count: files.length, completed: files.filter(task => task.status === 'completed').length, pending: tasks.filter(active).length, issues: tasks.filter(attention).length, seconds: stable && speed > 0 ? Math.ceil(remaining / speed) : undefined }
}
