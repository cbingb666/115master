import type { Share } from '@115master/drive115'
import { getFilesItemId } from '@/utils/filesItem'

/** 获取文件ID */
export function getFileIds(items: Share.Entity.FilesItem[]): string[] {
  return items.map(item => getFilesItemId(item))
}

/** 拆分重命名的可编辑名称与固定扩展名；文件夹完整编辑。 */
export function splitRenameName(item: Pick<Share.Entity.FilesItem, 'fc' | 'n'>): { name: string, extension: string } {
  const dot = item.n.lastIndexOf('.')
  if (item.fc === 0 || dot <= 0 || dot === item.n.length - 1)
    return { name: item.n, extension: '' }

  return { name: item.n.slice(0, dot), extension: item.n.slice(dot) }
}

/** 与官方重命名请求一致，将主体与固定后缀拼为完整名称后提交。 */
export function composeRenamedName(item: Pick<Share.Entity.FilesItem, 'fc' | 'n'>, input: string): string {
  return `${input}${splitRenameName(item).extension}`
}

/** 汇总批量操作中的错误消息。 */
export function summarizeErrors(errors: (string | undefined)[]): string {
  const groups = errors.reduce((groups, error) => {
    const message = error?.trim() || '未知错误'
    groups.set(message, (groups.get(message) ?? 0) + 1)
    return groups
  }, new Map<string, number>())

  return [...groups]
    .map(([message, count]) => count > 1 ? `${message}（${count} 个）` : message)
    .join('；')
}
