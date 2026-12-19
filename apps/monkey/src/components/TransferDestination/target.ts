import type { Share } from '@115master/drive115'
import { ALL_FILES_LABEL } from '@/constants'

export interface TransferTarget {
  source: 'global' | 'current'
  cid: string | null
  path: readonly Pick<Share.Entity.PathItem, 'cid' | 'name'>[]
  error?: string
}

export function snapshotTarget(target: TransferTarget) {
  const { cid, source } = target
  const root = { cid: '0', name: ALL_FILES_LABEL }
  const path = cid === '0' ? [root] : target.path.map(({ cid, name }) => cid === '0' ? root : { cid, name })
  const last = path[path.length - 1]
  const error = target.error || (!cid
    ? source === 'global' ? '尚未设置全局默认目录' : '此页面没有唯一的保存目录'
    : last?.cid !== cid || !last.name ? '无法确认目标目录，请重新选择' : '')
  return {
    source,
    directory: cid && !error ? { cid, path } : null,
    error,
    blocked: cid && target.error ? { cid, message: target.error } : undefined,
  }
}
