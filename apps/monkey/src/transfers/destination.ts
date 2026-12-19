import type { TransferTarget } from '@/components/TransferDestination/target'
import { Core } from '@115master/drive115'
import { ALL_FILES_LABEL } from '@/constants'
import { drive115 } from '@/utils/drive115Instance'
import { writeDenied } from './writeDenied'

type Failure = 'retry' | 'denied' | 'invalid'
type Checked = TransferTarget & { failure?: Failure }
type Path = TransferTarget['path']
export type TransferSource = TransferTarget['source']
const directoryId = /^(?:0|[1-9]\d*)$/

export function missingDestination(source: TransferSource, error: string): TransferTarget {
  return { source, cid: null, path: [], error }
}

function readOnly(target: object) {
  const denied = (value: unknown) => value === false || value === 0 || value === '0'
  return ('writable' in target && denied(target.writable)) || ('can_write' in target && denied(target.can_write))
}

function deniedDestination(source: TransferSource): Checked {
  return { ...missingDestination(source, '无权写入该目录，请选择其他目录'), failure: 'denied' }
}

function snapshot(source: TransferSource, cid: string, path: Path): Checked {
  if (cid === '0' && !path.length)
    return { source, cid, path: [{ cid, name: ALL_FILES_LABEL }] }
  const last = path[path.length - 1]
  if (!directoryId.test(cid) || last?.cid !== cid || path.some(item => item.cid !== '0' && !item.name?.trim()))
    return missingDestination(source, '目标目录已失效，请重新选择目录')
  if (readOnly(last))
    return deniedDestination(source)
  return {
    source,
    cid,
    path: path.map(item => ({ cid: item.cid, name: item.cid === '0' ? ALL_FILES_LABEL : item.name })),
  }
}

export function currentDestination(cid: string, path: Path): TransferTarget {
  if (!cid)
    return missingDestination('current', '当前页面没有固定目录，请选择目录')
  return snapshot('current', cid, path)
}

export async function destinationIssue(source: TransferSource, cid: string, label: string, signal?: AbortSignal): Promise<{ kind: Failure, message: string } | undefined> {
  const checked = await validateDestination({ source, cid, path: [] }, signal)
  if (checked.error)
    return { kind: checked.failure ?? 'invalid', message: checked.error }
  if (checked.path.map(item => item.name).join(' / ') !== label)
    return { kind: 'invalid', message: '目录路径已更改，请重新选择目录' }
}

export async function validateDestination(target: TransferTarget, signal?: AbortSignal): Promise<Checked> {
  const { source, cid } = target
  if (!cid)
    return missingDestination(source, target.error || (source === 'global' ? '尚未设置全局默认目录' : '请选择目录'))
  if (!directoryId.test(cid))
    return missingDestination(source, '目标目录已失效，请重新选择目录')
  const retry = (): Checked => ({ ...missingDestination(source, '暂时无法访问目标目录，请稍后重试'), failure: 'retry' })
  try {
    const result = await drive115.file.getFilesWithFallback({ aid: 1, cid, show_dir: 1, offset: 0, limit: 1, format: 'json' }, signal)
    if (readOnly(result) || (!result.state && /权限|无权|只读/.test(result.message)))
      return deniedDestination(source)
    if (!result.state && /网络|超时|稍后重试|timeout|network/i.test(result.message))
      return retry()
    if (!result.state || !Array.isArray(result.path))
      return missingDestination(source, '目标目录已失效或无法访问，请重新选择目录')
    const directory = snapshot(source, cid, result.path)
    if (!directory.cid || cid === '0' || signal?.aborted)
      return directory
    /** 文件属性补充回收站等状态。属性格式不兼容时仍以列表路径为准，网络异常则需重试。 */
    const info = await drive115.file.getFileInfo?.({ cid }, signal).catch((error) => {
      if (error instanceof Core.Drive115Error && error.code === Core.Drive115ErrorCode.DecodeError)
        return undefined
      throw error
    })
    const state = info?.data?.availability_state
    if (state === 1 || (!info?.state && /回收站/.test(info?.message ?? '')))
      return missingDestination(source, '目标目录已移入回收站，请选择其他目录')
    if (state === 2 || (!info?.state && /已被?删除|不存在/.test(info?.message ?? '')))
      return missingDestination(source, '目标目录已失效，请选择其他目录')
    if (state === 3 || (info && !info.state && (/权限|无权/.test(info.message) || writeDenied(info.message, info.code))))
      return deniedDestination(source)
    if (info && !info.state)
      return retry()
    return directory
  }
  catch (error) {
    const { code, message } = Core.toDrive115Error(error)
    if (/不存在|已被?删除|已失效/.test(message))
      return missingDestination(source, '目标目录已失效，请重新选择目录')
    if (writeDenied(message, code))
      return deniedDestination(source)
    return retry()
  }
}
