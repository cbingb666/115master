import type { Share } from '@115master/drive115'
import { ALL_FILES_LABEL } from '@/constants'
import { drive115 } from '@/utils/drive115Instance'

type PathItem = Pick<Share.Entity.PathItem, 'cid' | 'name'>
export type TransferSource = 'current' | 'global'
const directoryId = /^(?:0|[1-9]\d*)$/

export interface TransferDestination {
  source: TransferSource
  cid: string
  path: PathItem[]
  reason?: string
}

export function missingDestination(source: TransferSource, reason: string): TransferDestination {
  return { source, cid: '', path: [], reason }
}

function readOnly(target: object) {
  const denied = (value: unknown) => value === false || value === 0 || value === '0'
  return ('writable' in target && denied(target.writable)) || ('can_write' in target && denied(target.can_write))
}

function snapshot(source: TransferSource, cid: string, path: PathItem[]): TransferDestination {
  if (cid === '0' && !path.length)
    return { source, cid, path: [{ cid, name: ALL_FILES_LABEL }] }
  const last = path[path.length - 1]
  if (!directoryId.test(cid) || last?.cid !== cid || path.some(item => item.cid !== '0' && !item.name?.trim()))
    return missingDestination(source, '目标目录已失效，请重新选择目录')
  if (readOnly(last))
    return missingDestination(source, '无权写入该目录，请选择其他目录')
  return {
    source,
    cid,
    path: path.map(item => ({ cid: item.cid, name: item.cid === '0' ? ALL_FILES_LABEL : item.name })),
  }
}

export function currentDestination(cid: string, path: PathItem[]): TransferDestination {
  if (!cid)
    return missingDestination('current', '当前页面没有固定目录，请选择目录')
  return snapshot('current', cid, path)
}

export async function validateDestination(target: TransferDestination, signal?: AbortSignal): Promise<TransferDestination> {
  const { source, cid } = target
  if (!cid)
    return missingDestination(source, target.reason || (source === 'global' ? '尚未设置全局默认目录' : '请选择目录'))
  if (!directoryId.test(cid))
    return missingDestination(source, '目标目录已失效，请重新选择目录')
  try {
    const result = await drive115.file.getFilesWithFallback({ aid: 1, cid, show_dir: 1, offset: 0, limit: 1, format: 'json' }, signal)
    if (readOnly(result) || (!result.state && /权限|无权|只读/.test(result.message)))
      return missingDestination(source, '无权写入该目录，请选择其他目录')
    if (!result.state || !Array.isArray(result.path))
      return missingDestination(source, '目标目录已失效或无法访问，请重新选择目录')
    return snapshot(source, cid, result.path)
  }
  catch {
    return missingDestination(source, '无法访问目标目录，请重新选择目录')
  }
}
