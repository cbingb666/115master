import type { Share } from '@115master/drive115'
import type { DriveListPage } from './queryCore'
import { Drive115Error, Drive115ErrorCode } from '@115master/drive115/offline-web'
import { getFilesItemId } from '@/utils/filesItem'

type Item = Share.Entity.FilesItem

export type ReadDrivePage = (page: number, signal: AbortSignal) => Promise<DriveListPage>

function isPinned(item: Item) {
  return item.is_top === 1
}

function changedList() {
  return new Drive115Error('收藏列表发生变化或响应不完整，请刷新后重试', Drive115ErrorCode.Unknown)
}

/** 一次查询中的服务端分页和两个归并游标。切换页码时继续按需读取。 */
export function createFavoriteTimePages(size: number, asc: 0 | 1, fcMix: 0 | 1, readSource: ReadDrivePage) {
  const source = new Map<number, DriveListPage>()
  const merged: Item[] = []
  const seen = new Set<string>()
  let pinned = 0
  let regular: number | undefined
  let boundary = 0
  let queued = Promise.resolve()

  async function getSource(page: number, signal: AbortSignal) {
    signal.throwIfAborted()
    const cached = source.get(page)
    if (cached)
      return cached
    const data = await readSource(page, signal)
    signal.throwIfAborted()
    if (data.order !== 'star_time' || Number(data.asc) !== asc
      || data.items.length !== Math.min(size, Math.max(0, data.total - (page - 1) * size))
      || (source.has(1) && source.get(1)!.total !== data.total)) {
      throw changedList()
    }
    source.set(page, data)
    return data
  }

  async function findRegularStart(first: DriveListPage, signal: AbortSignal) {
    const index = first.items.findIndex(item => !isPinned(item))
    if (index >= 0)
      return index
    const end = Math.ceil(first.total / size)
    /** 先找包含普通项的页，再在最后一个全置顶页和该页之间二分定位。 */
    let low = 1
    let high = 2
    while (high <= end && (await getSource(high, signal)).items.every(isPinned)) {
      low = high
      high *= 2
    }
    high = Math.min(high, end + 1)
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2)
      if ((await getSource(middle, signal)).items.every(isPinned))
        low = middle
      else
        high = middle
    }
    if (high > end)
      return first.total
    const start = (high - 1) * size
    return start + (await getSource(high, signal)).items.findIndex(item => !isPinned(item))
  }

  async function itemAt(index: number, signal: AbortSignal) {
    const page = await getSource(Math.floor(index / size) + 1, signal)
    const item = page.items[index % size]
    if (!item || item.star_time === undefined || !Number.isFinite(Number(item.star_time)))
      throw changedList()
    return item
  }

  function compare(a: Item, b: Item) {
    const delta = Number(a.star_time) - Number(b.star_time)
    return asc ? delta : -delta
  }

  async function read(page: number, signal: AbortSignal): Promise<DriveListPage> {
    const first = await getSource(1, signal)
    if (regular === undefined) {
      boundary = await findRegularStart(first, signal)
      regular = boundary
    }
    const end = Math.min(page * size, first.total)
    while (merged.length < end) {
      const top = pinned < boundary ? await itemAt(pinned, signal) : undefined
      const normal = regular < first.total ? await itemAt(regular, signal) : undefined
      signal.throwIfAborted()
      /** 同秒时保留组内顺序，置顶项先于同秒的普通项。 */
      const takeTop = !!top && (!normal || compare(top, normal) <= 0)
      const next = takeTop ? top : normal
      const previous = merged[merged.length - 1]
      if (!next || isPinned(next) !== takeTop
        || (previous && compare(previous, next) > 0) || seen.has(getFilesItemId(next))) {
        throw changedList()
      }
      seen.add(getFilesItemId(next))
      merged.push(next)
      if (takeTop)
        pinned++
      else
        regular++
    }
    return { ...first, asc, fcMix, page, items: merged.slice((page - 1) * size, end) }
  }

  return (page: number, signal: AbortSignal) => {
    const result = queued.then(() => read(page, signal))
    queued = result.then(() => {}, () => {})
    return result
  }
}
