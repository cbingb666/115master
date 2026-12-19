import type { GalleryContext, GalleryImage, GalleryOptions, GalleryRow, GalleryViewport } from './types'
import { GalleryImages, loadImage } from './images'
import { GalleryBudget, GalleryPool } from './read'
import { PreviewBatch, PreviewRow } from './row'

function rowKey<Meta>(scope: string, row: GalleryRow<Meta>) {
  return JSON.stringify([scope, row.id, row.version, row.pickCode, Boolean(row.resolve)])
}

function sourceUrl(pickCode: string) {
  return new URL(`/api/video/m3u8/${encodeURIComponent(pickCode)}.m3u8`, location.origin).href
}

export function createGalleryScheduler<Meta = unknown>({ update, sourceUrl: master = sourceUrl }: GalleryOptions<Meta>) {
  const pool = new GalleryPool()
  const images = new GalleryImages()
  const records = new Map<string, PreviewRow<Meta>>()
  const visible = new Map<string, PreviewRow<Meta>>()
  const batches = new Map<string, PreviewBatch>()
  let directory = new AbortController()
  let current: GalleryViewport<Meta> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let scrolling = false
  let disposed = false

  function context(row: PreviewRow<Meta>, signal: AbortSignal): GalleryContext {
    const scope = directory.signal
    const { first, extra } = row.batch
    const hasFirst = row.items.length > 0
    return {
      signal,
      bad: row.bad,
      retry: row.retried,
      reduced: Boolean(current?.reduced),
      decode: run => pool.decode(signal, run),
      read: (request) => {
        const shared = request.kind === 'directory' && request.signal
        const supplement = hasFirst && (request.kind === 'still' || request.kind === 'segment')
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
      void row.step(context(row, controller.signal), master).catch((error) => {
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
    const { scope, rows, top, height, reduced } = current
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
    pool.configure(false, reduced)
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
    const changed = value.scope !== current?.scope
    const inputs = new Map(value.rows.map(input => [rowKey(value.scope, input), input]))
    if (changed) {
      directory.abort()
      directory = new AbortController()
      scrolling = false
    }
    const wait = changed || value.scrolled || value.rows.some(input =>
      (input.resolve || input.pickCode) && !visible.has(rowKey(value.scope, input)))
    const reduced = value.reduced && !current?.reduced
    current = value
    scrolling ||= value.scrolled
    if (wait || value.paused)
      pool.configure(true, value.reduced)
    for (const [key, row] of visible) {
      if (!inputs.has(key)) {
        visible.delete(key)
        remove(row)
      }
      else if (reduced || (wait && row.items.length && row.running)) {
        row.cancel()
      }
    }
    for (const [key, input] of inputs) {
      const row = records.get(key)
      if (row) {
        row.resume(input, value.reduced)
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

  function retry(id: string) {
    const row = [...visible.values()].find(item => item.input.id === id)
    if (row?.snapshot().retryable) {
      row.retry()
      update(id, row.snapshot())
      pump()
    }
  }

  function clear() {
    clearTimeout(timer)
    timer = undefined
    current = undefined
    directory.abort()
    for (const row of visible.values())
      remove(row)
    visible.clear()
    records.clear()
    batches.clear()
    images.clear()
  }

  async function openImage(image: GalleryImage, signal: AbortSignal) {
    const active = AbortSignal.any([signal, directory.signal])
    active.throwIfAborted()
    const explicit = new GalleryPool()
    const budget = new GalleryBudget()
    const blob = await loadImage(image, {
      signal: active,
      read: request => explicit.read(request, budget, '', active),
      decode: run => explicit.decode(active, run),
      bad: new Set(),
      reduced: false,
      retry: false,
    })
    active.throwIfAborted()
    if (!blob)
      throw new Error('图片无法解码')
    const url = images.put(blob, { visible: true }, () => {})
    active.addEventListener('abort', () => images.remove(url), { once: true })
    return url
  }

  return {
    viewport,
    retry,
    openImage,
    clear,
    dispose() {
      disposed = true
      clear()
    },
    budget: () => current && batches.get(current.scope),
  }
}
