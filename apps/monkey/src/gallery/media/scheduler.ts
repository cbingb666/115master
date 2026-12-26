import type { GalleryContext, GalleryImage, GalleryOptions, GalleryRow, GalleryState, GalleryViewport } from './types'
import { Share } from '@115master/drive115'
import { imageCache } from '@/utils/cache'
import { GalleryImages, loadImage } from './images'
import { GalleryPool, onlineArtworkPool } from './read'
import { PreviewRow } from './row'

function rowKey<Meta>(scope: string, row: GalleryRow<Meta>) {
  return JSON.stringify([scope, row.id, row.version, row.pickCode])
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
  let directory = new AbortController()
  let current: GalleryViewport<Meta> | undefined
  let disposed = false

  function context(row: PreviewRow<Meta>, turn: AbortSignal): GalleryContext {
    const scope = directory.signal
    const signal = AbortSignal.any([scope, turn])
    return {
      signal,
      bad: row.bad,
      retry: row.retried,
      decode: run => pool.decode(signal, run),
      read: (request) => {
        const shared = request.kind === 'directory' && request.signal
        const queue = request.online && (request.kind === 'poster' || request.kind === 'still') ? onlineArtworkPool : pool
        return queue.read(request, row.input.id, shared ? scope : signal)
      },
    }
  }

  function pump() {
    if (!current || current.paused)
      return
    const { fast, scrolling } = current
    const pending = [...visible.values()].filter(row => row.status === 'loading')
    const moving = scrolling || fast
    const first = pending.filter(row => !row.items.length && (!fast || !row.checkedCache)
      && ((!moving && !row.input.ahead) || row.canPreview()))
    const visibleFirst = first.filter(row => !row.input.ahead)
    const remaining = moving ? [] : pending.filter(row => !row.input.ahead && row.items.length)
    const turns = Math.min(...remaining.map(row => row.turns))
    const wave = visibleFirst.length ? visibleFirst : [...first, ...remaining.filter(row => row.turns === turns)]
    for (const row of wave) {
      if (row.running || !row.visible)
        continue
      const controller = new AbortController()
      row.running = controller
      const ctx = context(row, controller.signal)
      const task = fast ? row.restoreFirst(ctx) : row.step(ctx, master, sources, scrolling || !!row.input.ahead)
      void task.catch((error) => {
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
    if (!current || current.paused || !current.rows.length || current.height <= 0)
      return
    const { scope, rows } = current
    for (const input of rows) {
      if (!input.resolve && !input.pickCode)
        continue
      const key = rowKey(scope, input)
      if (!visible.has(key)) {
        const row = new PreviewRow(input, images)
        records.set(key, row)
        visible.set(key, row)
        update(input.id, row.snapshot())
      }
    }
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
    }
    const oldIds = new Set([...visible.values()].map(row => row.input.id))
    const newIds = new Set(value.rows.map(input => input.id))
    const added = changed || value.rows.some(input => (input.resolve || input.pickCode) && !oldIds.has(input.id))
    current = value
    for (const [key, row] of visible) {
      if (!inputs.has(key)) {
        visible.delete(key)
        remove(row)
        if (!changed && newIds.has(row.input.id)) {
          row.dispose()
          records.delete(key)
        }
      }
      else if ((added || value.scrolling || inputs.get(key)?.ahead) && row.items.length && row.running) {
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
    pool.configure(value.paused)
    settle()
  }

  function forget(scope: string, parentId?: string) {
    for (const [key, row] of records) {
      if (key !== rowKey(scope, row.input) || (parentId !== undefined && row.input.parentId !== parentId))
        continue
      if (visible.delete(key))
        update(row.input.id, undefined)
      row.dispose()
      records.delete(key)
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

  function revoke(keep?: (id: string, state: GalleryState<Meta>) => GalleryState<Meta> | undefined) {
    current = undefined
    directory.abort()
    for (const row of visible.values()) {
      row.visible = false
      row.cancel()
      retained.set(row.input.id, row.snapshot())
    }
    visible.clear()
    records.clear()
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

  const imagesRef = new WeakRef(images)
  const unregisterImageClear = imageCache.onClear?.(() => {
    const currentImages = imagesRef.deref()
    if (!currentImages) {
      unregisterImageClear?.()
      return
    }
    currentImages.clear()
  })

  async function openImage(image: GalleryImage, signal: AbortSignal) {
    const active = AbortSignal.any([signal, directory.signal])
    active.throwIfAborted()
    const blob = await loadImage(image, {
      signal: active,
      read: request => request.online && (request.kind === 'poster' || request.kind === 'still')
        ? onlineArtworkPool.read({ ...request, interactive: true }, '', active)
        : explicit.read(request, '', active),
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

  function requeueAffected(affectedCategories: readonly string[]) {
    if (!affectedCategories.length)
      return
    let touchedVisible = false
    for (const [key, row] of records) {
      if (row.requeueIfUnmatched(affectedCategories) && visible.has(key)) {
        update(row.input.id, row.snapshot())
        touchedVisible = true
      }
    }
    if (touchedVisible)
      pump()
  }

  return {
    viewport,
    forget,
    retry,
    openImage,
    rejectPicture,
    requeueAffected,
    revoke,
    clear,
    dispose() {
      disposed = true
      unregisterImageClear?.()
      clear()
    },
  }
}
