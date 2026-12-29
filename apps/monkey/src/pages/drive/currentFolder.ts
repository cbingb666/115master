import type { Share } from '@115master/drive115'
import { promise } from '@115master/utils'
import { hasPersonalConflict } from '@/pages/recent/personal'
import { drive115 } from '@/utils/drive115Instance'

type Path = Pick<Share.Entity.PathItem, 'cid' | 'name' | 'pid' | 'aid'>[]

export function currentFolder(uid: string, cid: string, path: Path) {
  const folder = path[path.length - 1]
  const parent = path[path.length - 2]
  if (!/^[1-9]\d*$/.test(uid) || !folder || !parent || folder.cid !== cid || path[0]?.cid !== '0'
    || ['云下载', '最近接收'].includes(folder.name) || new Set(path.map(item => item.cid)).size !== path.length) {
    return
  }
  if (path.some((item, index) => !item.name?.trim() || (index > 0
    && (!/^[1-9]\d*$/.test(item.cid) || item.aid !== '1' || hasPersonalConflict(item, uid, item.cid) || item.pid !== path[index - 1]?.cid)))) {
    return
  }
  return {
    uid,
    id: cid,
    name: folder.name,
    parent: parent.cid,
    path: path.map(({ cid, name }) => ({ cid, name })),
  }
}

type Target = NonNullable<ReturnType<typeof currentFolder>>

/** 不指定排序字段，沿用父目录记忆的顺序。只读到目标的下一个同级文件夹。 */
export async function verifyFolder(target: Target, signal: AbortSignal) {
  let offset = 0
  let previous: string | undefined
  let found = false
  while (!signal.aborted) {
    const result = await drive115.file.getFiles({
      aid: 1,
      cid: target.parent,
      nf: '1',
      show_dir: 1,
      natsort: 1,
      offset,
      limit: 1000,
      format: 'json',
    }, signal)
    if (signal.aborted || result.state !== true || result.offset !== offset || !result.data.length
      || !Number.isSafeInteger(result.count) || result.count < offset + result.data.length
      || hasPersonalConflict(result, target.uid, target.parent) || result.path.length !== target.path.length - 1
      || result.path.some(({ cid, name }, index) => cid !== target.path[index]?.cid || (index > 0 && name !== target.path[index]?.name))) {
      return
    }
    for (const item of result.data) {
      if (item.fc !== 0)
        continue
      if (item.pid !== target.parent || !/^[1-9]\d*$/.test(item.cid))
        return
      if (item.cid === target.id) {
        if (found || item.n !== target.name || hasPersonalConflict(item, target.uid, target.id))
          return
        found = true
      }
      else if (found) {
        return { focus: item.cid }
      }
      else {
        previous = item.cid
      }
    }
    offset += result.data.length
    if (offset >= result.count)
      return found ? { focus: previous } : undefined
    await promise.promiseDelay(1000)
  }
}
