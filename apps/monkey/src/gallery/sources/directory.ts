import type { Api, Share } from '@115master/drive115'
import type { sourceClock, SourceIO } from './io'
import type { SourceContext, SourceOptions } from './types'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { untilAbort, WEB_API } from './io'
import { SourceError } from './types'

type Item = Share.Entity.FilesItem
type File = Share.Entity.FileItem

export function createDirectory({ cid, snapshot }: SourceOptions, io: SourceIO, clock: ReturnType<typeof sourceClock>) {
  const items = new Map<string, Item>()
  const { order = 'file_name', asc = 1, fcMix = 0 } = snapshot ?? {}
  let total = snapshot?.total
  let remaining = 5
  let deadline: number | undefined
  let pending: { controller: AbortController, promise: Promise<File[]>, count: number } | undefined
  let failure: unknown
  let complete: File[] | undefined

  function append(page: readonly Item[]) {
    for (const item of page) {
      const id = getFilesItemId(item)
      if (!id || items.has(id) || !item.n || getFilesItemParent(item) !== cid
        || (item.fc !== 0 && item.fc !== 1)) {
        throw new SourceError('incomplete')
      }
      items.set(id, item)
    }
  }

  async function collect(ctx: SourceContext) {
    if (!items.size && snapshot)
      append(snapshot.items)
    if (total !== undefined && (!Number.isSafeInteger(total) || total < items.size))
      throw new SourceError('incomplete')
    while (total === undefined || items.size < total) {
      if (!remaining || (total !== undefined && total - items.size > remaining * 200))
        throw new SourceError('incomplete')
      const url = new URL('/files', WEB_API)
      url.search = new URLSearchParams({
        aid: '1',
        cid,
        show_dir: '1',
        format: 'json',
        offset: String(items.size),
        limit: '200',
        o: order,
        asc: String(asc),
        fc_mix: String(fcMix),
      }).toString()
      remaining--
      const bytes = await io.request(ctx, { url: url.href, kind: 'directory', limit: 1024 * 1024 })
      const page: Api.FileApi.Res.Files = JSON.parse(new TextDecoder().decode(bytes))
      if (page.state !== true)
        throw new SourceError('unavailable', undefined, '目录接口返回异常，无法确认目录文件')
      if (!Array.isArray(page.data) || !Number.isSafeInteger(page.count)
        || (total !== undefined && page.count !== total) || page.offset !== items.size
        || page.order !== order || page.is_asc !== asc || page.fc_mix !== fcMix
        || page.data.length !== Math.min(200, page.count - items.size)) {
        throw new SourceError('incomplete')
      }
      total = page.count
      append(page.data)
    }
    return [...items.values()].filter((item): item is File => item.fc === 1)
  }

  async function get(ctx: SourceContext) {
    ctx.signal.throwIfAborted()
    if (complete)
      return complete
    if (!pending) {
      if (failure) {
        if (!ctx.retry)
          throw failure
        items.clear()
        remaining = 5
        total = snapshot?.total
        failure = undefined
      }
      if (deadline === undefined || ctx.retry)
        deadline = clock.now() + 10000
      const controller = new AbortController()
      const promise = clock.within(deadline, controller.signal, signal => collect({ ...ctx, signal }))
      pending = { controller, promise, count: 0 }
      promise.then((files) => {
        complete = files
      }, (error) => {
        if (!controller.signal.aborted)
          failure = error
      }).finally(() => {
        if (pending?.controller === controller)
          pending = undefined
      })
    }
    const task = pending
    task.count++
    try {
      return await untilAbort(task.promise, ctx.signal)
    }
    finally {
      if (--task.count === 0 && !complete) {
        task.controller.abort()
        if (pending === task)
          pending = undefined
      }
    }
  }

  function isComplete() {
    if (complete)
      return true
    return snapshot !== undefined && Number.isSafeInteger(snapshot.total) && snapshot.items.length >= snapshot.total
  }

  function clear() {
    pending?.controller.abort()
    items.clear()
    complete = undefined
  }
  return { get, isComplete, clear }
}
