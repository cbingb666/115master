import type { Api } from '@115master/drive115'
import type { IRequest } from '@115master/shared'
import { Drive115Error, getFileInfo, listFiles, listOfflineTasks, userAccount } from '@115master/drive115/offline-web'
import { InfraError } from '@115master/shared'
import { ManualAction } from './budget'
import { canonicalBtih, parseMagnet } from './candidate'
import { magnetRequest } from './request'
import { readMagnetResponse } from './service'
import { validCid, validUid } from './settings'

type Row = Record<string, unknown>
export interface Video {
  id: string
  name: string
  size: number
  pick: string
  directory: string
}
export interface Lookup {
  kind: 'loading' | 'ready' | 'more' | 'empty' | 'waiting' | 'searching' | 'busy' | 'saving' | 'folder' | 'missing' | 'none' | 'failed'
    | 'partial' | 'verify' | 'unknown' | 'login' | 'account' | 'expired' | 'timeout' | 'invalid' | 'unsupported'
  uid?: string
  videos?: Video[]
  name?: string
  progress?: number
  folder?: string
  cursor?: { count: number, pages: number, seen: string[] }
}

function id(value: unknown) {
  const text = Number.isSafeInteger(value) ? String(value) : value
  return validCid(text) ? text : undefined
}

function integer(value: unknown) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

function check(ok: unknown): asserts ok {
  if (!ok)
    throw new Error('未能核实结果')
}

function personal(row: Row, uid: string) {
  for (const key of ['user_id', 'owner_id', 'file_user_id', 'file_uid', 'uid'])
    check(row[key] === undefined || id(row[key]) === uid)
  for (const key of ['aid', 'area_id', 'file_aid', 'file_area_id'])
    check(row[key] === undefined || integer(row[key]) === 1)
  for (const key of ['hidden', 'is_hidden', 'hide', 'is_hide', 'is_secret', 'is_private', 'is_shared', 'is_from_share', 'is_share', 'share_id', 'is_share_file', 'share'])
    check(row[key] === undefined || row[key] === false || integer(row[key]) === 0)
  check(row.share_uid === undefined && row.share_code === undefined && row.share_type === undefined)
}

class LoginRequired extends Error {}

function failure(error: unknown): Lookup {
  if (error instanceof ManualAction)
    return { kind: error.kind }
  if (error instanceof Drive115Error && error.action === 'verify')
    return { kind: 'verify' }
  if (error instanceof LoginRequired
    || (error instanceof Drive115Error && error.action === 'relogin')
    || (error instanceof InfraError && error.statusCode === 401)) {
    return { kind: 'login' }
  }
  if (error instanceof InfraError && error.message.includes('超时'))
    return { kind: 'timeout' }
  return { kind: 'unknown' }
}

function success<T extends { state: boolean, code: number }>(result: T) {
  if (result.code === 911)
    throw new ManualAction('verify')
  if ([99, 401, 990001].includes(result.code))
    throw new LoginRequired()
  check(result.state && result.code === 0)
  return result
}

export interface LookupObserver {
  account: (uid: string) => void
  matched: () => void
}

function reader(request: IRequest, signal: AbortSignal, observer?: LookupObserver) {
  async function account() {
    signal.throwIfAborted()
    const res = await userAccount(request, {}, signal).then(readMagnetResponse<Api.UserApi.Res.UserAq>)
    const uid = id(res.data?.uid)
    if (!res.code && (!res.state || uid === '0'))
      throw new LoginRequired()
    success(res)
    check(validUid(uid))
    return uid
  }

  async function metadata(fid: string, uid: string) {
    signal.throwIfAborted()
    const result = await getFileInfo(request, { cid: fid }, signal).then(readMagnetResponse<Row>)
    if (!result.state && /不存在|已删除|回收站/.test(result.message) && ![99, 401, 911, 770004].includes(result.code))
      return
    success(result)
    const data = (result.data ?? result) as Row
    personal(result, uid)
    personal(data, uid)
    for (const row of [result, data]) {
      if (row.availability_state !== undefined) {
        const state = integer(row.availability_state)
        if (state === 1 || state === 2)
          return
        check(state === 0)
      }
      check(row.file_id === undefined || id(row.file_id) === fid)
    }
    check(id(data.file_id) === fid && (data.state === undefined || data.state === true))
    return data
  }

  /** category/get 给出身份和可用性。只在已知成员的父目录中精确查 fid，绝不从目录反推任务成员。 */
  const listings = new Map<string, Row[]>()
  async function file(data: Row, uid: string) {
    const fid = id(data.file_id)
    const directory = id(data.parent_id)
    const size = integer(data.file_size)
    check(fid && directory && integer(data.file_category) === 1 && size !== undefined)
    let rows = listings.get(directory)
    if (!rows) {
      signal.throwIfAborted()
      const res = success(await listFiles(request, {
        aid: 1,
        cid: directory,
        show_dir: 0,
        offset: 0,
        limit: 1150,
        format: 'json',
      }, signal).then(readMagnetResponse<Row>))
      personal(res, uid)
      check(Array.isArray(res.path) && id(res.path[res.path.length - 1]?.cid) === directory && Array.isArray(res.data))
      check(integer(res.offset) === 0 && integer(res.count) === res.data.length)
      rows = res.data
      listings.set(directory, rows)
    }
    const hits = rows.filter(row => id(row.fid) === fid)
    const row = hits[0]
    check(row && hits.length === 1 && integer(row.fc) === 1 && integer(row.s) === size)
    personal(row, uid)
    check(row.availability_state === undefined || integer(row.availability_state) === 0)
    check((row.cid === undefined || id(row.cid) === directory) && (row.pid === undefined || id(row.pid) === directory))
    if (integer(row.iv) === 0)
      return { size }
    check((data.iv === undefined || integer(data.iv) === 1) && (data.is_video === undefined || integer(data.is_video) === 1))
    check(integer(row.iv) === 1 && size > 0 && typeof row.n === 'string' && row.n.trim())
    check(typeof row.pc === 'string' && /^[\da-z]+$/i.test(row.pc) && (!data.pick_code || data.pick_code === row.pc))
    return { size, video: { id: fid, directory, size, name: row.n, pick: row.pc } }
  }

  async function resolve(task: Row, uid: string): Promise<Lookup> {
    personal(task, uid)
    if (task.display_status === 'failed' || task.display_status === 'forbidden' || task.status === -1 || (task.status === 2 && task.move === -1))
      return { kind: 'failed' }
    if (task.status === 0 || task.status === 1 || task.status === 4) {
      check(task.display_status !== 'finished')
      if (task.status !== 1)
        return { kind: task.status === 4 ? 'searching' : 'waiting' }
      const value = task.percentDone
      return { kind: 'busy', progress: typeof value === 'number' && value >= 0 && value <= 100 ? value : undefined }
    }
    check(task.status === 2 && (!task.display_status || task.display_status === 'finished'))
    if (task.move === 0)
      return { kind: 'saving' }
    const parent = id(task.wp_path_id)
    const root = id(task.file_id)
    if (task.move === 2)
      return { kind: 'partial', folder: parent }
    if (task.move !== 1)
      return { kind: 'unknown' }
    if (!root || root === '0' || root === parent)
      return parent ? { kind: 'folder', folder: parent } : { kind: 'missing' }

    const info = await metadata(root, uid)
    if (!info)
      return { kind: 'missing' }
    const videos: Video[] = []
    let folder: string | undefined
    const total = integer(task.size)
    if (integer(info.file_category) === 1) {
      if (task.files !== undefined)
        check(Array.isArray(task.files) && task.files.length === 1 && id(task.files[0]?.file_id) === root)
      check((task.move_count === undefined || integer(task.move_count) === 1) && total === integer(info.file_size))
      const item = await file(info, uid)
      if (item.video)
        videos.push(item.video)
      folder = id(info.parent_id)
    }
    else {
      check(integer(info.file_category) === 0)
      folder = root
      // Web 未保证返回清单。只有显式的结果文件 ID、完整计数和总字节数都能核对时才选片。
      /** 添加任务回执的 files[].id 可能是种子索引，不能用于此处。 */
      const members = task.files
      if (!Array.isArray(members) || !members.length || members.length > 32 || integer(task.move_count) !== members.length)
        return { kind: 'folder', folder }
      const ids = members.map(item => id(item?.file_id))
      check(new Set(ids).size === members.length && !ids.includes(root) && !ids.includes('0') && !ids.includes(undefined))
      let bytes = 0
      for (const fid of ids) {
        check(fid)
        const entry = await metadata(fid, uid)
        check(entry && (id(entry.parent_id) === root || (Array.isArray(entry.paths) && entry.paths.some(dir => id(dir.file_id) === root))))
        const item = await file(entry, uid)
        bytes += item.size
        if (item.video)
          videos.push(item.video)
      }
      check(bytes === total)
    }
    return videos.length ? { kind: 'ready', videos: videos.sort((a, b) => b.size - a.size) } : { kind: 'none', folder }
  }

  async function page(btih: string, page: number, uid: string, previous?: Lookup): Promise<Lookup> {
    signal.throwIfAborted()
    const raw = success(await listOfflineTasks(request, { page }, signal).then(readMagnetResponse<Row>))
    personal(raw, uid)
    const pages = integer(raw.page_count)
    const count = integer(raw.count)
    check(integer(raw.page) === page && pages !== undefined && count !== undefined && Array.isArray(raw.tasks))
    if (page > 1)
      check(previous?.cursor?.pages === pages && previous.cursor.count === count)
    if (count === 0) {
      check(!raw.tasks.length && page === 1 && pages <= 1)
      return { kind: 'empty' }
    }
    check(page <= pages && raw.tasks.length)
    const seen = new Set(previous?.cursor?.seen)
    let target: Row | undefined
    for (const task of raw.tasks) {
      check(typeof task?.url === 'string' && task.url.trim())
      const hash = /^magnet:/i.test(task.url) ? parseMagnet(task.url).btih : undefined
      const key = hash ?? task.url
      check(!seen.has(key))
      seen.add(key)
      if (typeof task.info_hash === 'string' && canonicalBtih(task.info_hash) === btih && hash !== btih)
        return { kind: 'unknown' }
      if (!hash && /^magnet:/i.test(task.url) && parseMagnet(task.url).error)
        return { kind: 'unknown' }
      if (hash === btih) {
        check(!task.info_hash || (typeof task.info_hash === 'string' && canonicalBtih(task.info_hash) === btih))
        target = task
      }
    }
    check(page === pages ? seen.size === count : seen.size < count)
    if (target) {
      observer?.matched()
      const result = await resolve(target, uid)
      if (typeof target.name === 'string' && target.name.trim())
        result.name = target.name.trim()
      return result
    }
    return page === pages ? { kind: 'empty' } : { kind: 'more', cursor: { count, pages, seen: [...seen] } }
  }

  return { account, page, file, metadata }
}

export async function lookup(btih: string, page: number, signal: AbortSignal, previous?: Lookup, request: IRequest = magnetRequest, observer?: LookupObserver): Promise<Lookup> {
  const read = reader(request, signal, observer)
  try {
    const uid = await read.account()
    if (previous?.uid && uid !== previous.uid)
      return { kind: 'account' }
    observer?.account(uid)
    const result = await read.page(btih, page, uid, previous)
    signal.throwIfAborted()
    return await read.account() === uid ? { ...result, uid } : { kind: 'account' }
  }
  catch (error) {
    return failure(error)
  }
}

export async function recheck(video: Video, uid: string, signal: AbortSignal, request: IRequest = magnetRequest): Promise<Lookup> {
  const read = reader(request, signal)
  try {
    if (await read.account() !== uid)
      return { kind: 'account' }
    const info = await read.metadata(video.id, uid)
    const current = info && (await read.file(info, uid)).video
    if (!current || current.pick !== video.pick || current.size !== video.size || current.directory !== video.directory)
      return { kind: 'expired' }
    return await read.account() === uid ? { kind: 'ready' } : { kind: 'account' }
  }
  catch (error) {
    const result = failure(error)
    return result.kind === 'unknown' ? { kind: 'expired' } : result
  }
}
