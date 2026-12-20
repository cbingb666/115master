import type { GalleryContext, GalleryImage, GalleryOptions, GalleryRow, GalleryState, GalleryViewport } from './types'
import { Share } from '@115master/drive115'
import { GalleryImages, loadImage } from './images'
import { GalleryBudget, GalleryPool } from './read'
import { PreviewBatch, PreviewRow } from './row'

function rowKey<Meta>(scope: string, row: GalleryRow<Meta>) {
  return JSON.stringify([scope, row.id, row.version, row.pickCode, Boolean(row.resolve)])
}

function sourceUrl(pickCode: string) {
  return new URL(`/api/video/m3u8/${encodeURIComponent(pickCode)}.m3u8`, (import.meta.env.DEV && location.hostname === '127.0.0.1') ? location.origin : Share.CONSTANT.URL_115.NORMAL).href
}

export function createGalleryScheduler<Meta = unknown>({ update, sources, sourceUrl: master = sourceUrl }: GalleryOptions<Meta>) {
  const retryAt = new Map<string, number>()
  const pool = new GalleryPool(retryAt)
  const explicit = new GalleryPool(retryAt)
  const images = new GalleryImages()
  const records = new Map<string, PreviewRow<Meta>>()
  const visible = new Map<string, PreviewRow<Meta>>()
  const retained = new Map<string, GalleryState<Meta>>()
  const batches = new Map<string, PreviewBatch>()
  let directory = new AbortController()
  let current: GalleryViewport<Meta> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let scrolling = false
  let disposed = false

  function context(row: PreviewRow<Meta>, turn: AbortSignal): GalleryContext {
    const scope = directory.signal
    const signal = AbortSignal.any([scope, turn])
    const { first, extra } = row.batch
    const hasFirst = row.items.length > 0
    return {
      signal,
      bad: row.bad,
      retry: row.retried,
      decode: run => pool.decode(signal, run),
      read: (request) => {
        /** 同目录配图的下载地址也由网盘目录接口提供，随对应剧照记账。 */
        const supplement = hasFirst && ['still', 'segment', 'directory'].includes(request.kind)
        const shared = !supplement && request.kind === 'directory' && request.signal
        return pool.read(request, supplement ? extra : first, row.input.id, shared ? scope : signal)
      },
    }
  }

  function pump() {
    if (!current || current.paused || timer !== undefined)
      return
    const pending = [...visible.values()].filter(row => row.status === 'loading')
    const first = pending.filter(row => !row.items.length)
    const turns = Math.min(...pending.map(row => row.turns))
    const wave = first.length ? first : pending.filter(row => row.turns === turns)
    for (const row of wave) {
      if (row.running || !row.visible)
        continue
      const controller = new AbortController()
      row.running = controller
      void row.step(context(row, controller.signal), master, sources).catch((error) => {
        if (!controller.signal.aborted)
          row.fail(error)
      }).finally(() => {
        if (controller.signal.aborted)
          return
        row.running = undefined
        if (row.items.length)
          row.turns++
        if (row.status !== 'loading')
          row.close()
        update(row.input.id, row.snapshot())
        pump()
      })
    }
  }

  function settle() {
    timer = undefined
    if (!current || current.paused || !current.rows.length || current.height <= 0)
      return
    const { scope, rows, top, height } = current
    let batch = batches.get(scope)
    if (!batch || (scrolling && (Math.abs(top - batch.top) >= batch.height || rows.every(row => !batch?.initial.has(row.id))))) {
      batch = new PreviewBatch(new Set(rows.map(row => row.id)), top, height)
      batches.set(scope, batch)
    }
    scrolling = false
    for (const input of rows) {
      if (!input.resolve && !input.pickCode)
        continue
      const key = rowKey(scope, input)
      if (!visible.has(key)) {
        const row = new PreviewRow(input, batch, images)
        records.set(key, row)
        visible.set(key, row)
        update(input.id, row.snapshot())
      }
    }
    pool.configure(false)
    pump()
  }

  function remove(row: PreviewRow<Meta>) {
    row.visible = false
    row.cancel()
    update(row.input.id, undefined)
  }

  function viewport(value: GalleryViewport<Meta>) {
    if (disposed)
      return
    if (retained.size)
      clear()
    const changed = value.scope !== current?.scope
    const inputs = new Map(value.rows.map(input => [rowKey(value.scope, input), input]))
    if (changed) {
      directory.abort()
      directory = new AbortController()
      scrolling = false
    }
    const added = value.rows.some(input =>
      (input.resolve || input.pickCode) && !visible.has(rowKey(value.scope, input)))
    const wait = changed || value.scrolled || added
    current = value
    scrolling ||= value.scrolled
    if (wait || value.paused)
      pool.configure(true)
    for (const [key, row] of visible) {
      if (!inputs.has(key)) {
        visible.delete(key)
        remove(row)
      }
      else if (added && row.items.length && row.running) {
        row.cancel()
      }
    }
    for (const [key, input] of inputs) {
      const row = records.get(key)
      if (row) {
        row.resume(input)
        if (!visible.has(key)) {
          visible.set(key, row)
          update(input.id, row.snapshot())
        }
      }
    }
    if (wait) {
      clearTimeout(timer)
      timer = setTimeout(settle, 150)
    }
    else if (timer === undefined) {
      settle()
    }
  }

  function forget(scope: string, parentId?: string) {
    if (parentId !== undefined || batches.delete(scope)) {
      for (const [key, row] of records) {
        if (key !== rowKey(scope, row.input) || (parentId !== undefined && row.input.parentId !== parentId))
          continue
        if (visible.delete(key))
          update(row.input.id, undefined)
        row.dispose()
        records.delete(key)
      }
    }
  }

  function retry(id: string) {
    const row = [...visible.values()].find(item => item.input.id === id)
    if (row?.retry()) {
      update(id, row.snapshot())
      pump()
    }
  }

  function rejectPicture(id: string, picture: string) {
    const row = [...visible.values()].find(item => item.input.id === id)
    if (row) {
      row.rejectPicture(picture)
      update(id, row.snapshot())
      pump()
    }
  }

  /** 部分撤权只保留调用方确认仍有权限的可见内容，不触发替代查询。 */
  function revoke(keep?: (id: string, state: GalleryState<Meta>) => GalleryState<Meta> | undefined) {
    clearTimeout(timer)
    timer = undefined
    current = undefined
    directory.abort()
    for (const row of visible.values()) {
      row.visible = false
      row.cancel()
      retained.set(row.input.id, row.snapshot())
    }
    visible.clear()
    records.clear()
    batches.clear()
    const urls = new Set<string>()
    for (const [id, prior] of retained) {
      const state = keep?.(id, prior)
      if (state) {
        retained.set(id, state)
        if (state.poster)
          urls.add(state.poster)
        for (const item of state.items)
          urls.add(item.url)
      }
      else {
        retained.delete(id)
      }
      update(id, state)
    }
    images.clear(urls)
  }

  function clear() {
    revoke()
  }

  async function openImage(image: GalleryImage, signal: AbortSignal) {
    const active = AbortSignal.any([signal, directory.signal])
    active.throwIfAborted()
    const budget = new GalleryBudget(32 * 1024 * 1024)
    const blob = await loadImage(image, {
      signal: active,
      read: request => explicit.read(request, budget, '', active),
      decode: run => explicit.decode(active, run),
      bad: new Set(),
      retry: false,
    })
    active.throwIfAborted()
    if (!blob)
      return null
    const url = images.put(blob, { visible: true }, () => {})
    active.addEventListener('abort', () => images.remove(url), { once: true })
    return url
  }

  return {
    viewport,
    forget,
    retry,
    openImage,
    rejectPicture,
    revoke,
    clear,
    dispose() {
      disposed = true
      clear()
    },
    budget: () => current && batches.get(current.scope),
  }
}
