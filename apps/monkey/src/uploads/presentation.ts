import type { UploadTask } from './queue'

export const active = (task: UploadTask) => ['queued', 'preparing', 'hashing', 'uploading', 'registering'].includes(task.status)
export const attention = (task: UploadTask) => ['failed', 'needs-file'].includes(task.status)
export const finished = (task: UploadTask) => ['completed', 'cancelled'].includes(task.status)
export function summarize(tasks: readonly UploadTask[]) {
  const files = tasks.filter(task => !task.directory)
  const total = files.reduce((sum, task) => sum + task.size, 0)
  const bytes = files.reduce((sum, task) => sum + Math.min(task.size, task.completed), 0)
  const speed = files.filter(task => task.status === 'uploading').reduce((sum, task) => sum + task.speed, 0)
  const stable = files.some(task => task.status === 'uploading' && task.session && task.completed >= task.session.partSize * 2)
  return { total, bytes, speed, percent: total ? Math.floor(bytes / total * 100) : tasks.length && tasks.every(task => task.status === 'completed') ? 100 : 0, count: files.length, completed: files.filter(task => task.status === 'completed').length, pending: tasks.filter(active).length, issues: tasks.filter(attention).length, seconds: stable && speed > 0 ? Math.ceil((total - bytes) / speed) : undefined }
}
