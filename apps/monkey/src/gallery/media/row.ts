import type { GalleryImages } from './images'
import type { GalleryContext, GalleryPicture, GalleryRow, GallerySource, GalleryState } from './types'
import { frameTargets, NoTranscode, openFrames } from './frames'
import { loadImage } from './images'
import { GalleryBudget, GalleryReadError } from './read'

export class PreviewBatch {
  first = new GalleryBudget()
  extra = new GalleryBudget()
  constructor(readonly initial: Set<string>, readonly top: number, readonly height: number) {}
}

interface Picture extends GalleryPicture {
  fingerprint?: string
  target?: number
}

/** 同一目录快照、许可及文件版本共用进度，重新进入视口仍由原批付费。 */
export class PreviewRow<Meta> {
  visible = true
  running?: AbortController
  status: GalleryState<Meta>['status'] = 'loading'
  bad = new Set<string>()
  retried = false
  turns = 0
  items: Picture[] = []
  private poster?: string
  private source?: GallerySource<Meta>
  private stream?: Awaited<ReturnType<typeof openFrames>>
  private targets?: number[]
  private failed: number[] = []

  constructor(public input: GalleryRow<Meta>, readonly batch: PreviewBatch, private images: GalleryImages) {}

  snapshot(): GalleryState<Meta> {
    const { source, items, status } = this
    return {
      meta: source?.meta,
      items: items.map(({ id, url, time }) => ({ id, url, time })),
      poster: this.poster,
      posterId: source?.poster?.id,
      total: source?.confirmed ? Math.max(source.stills.length, items.length) : undefined,
      bad: new Set(this.bad),
      status,
      retryable: !this.retried && status === 'failed',
    }
  }

  resume(input: GalleryRow<Meta>, reduced: boolean) {
    this.input = input
    this.visible = true
    if (this.poster)
      this.images.touch(this.poster)
    for (const item of this.items)
      this.images.touch(item.url)
    if (!reduced && this.status === 'reduced')
      this.status = 'loading'
  }

  cancel() {
    this.running?.abort()
    this.running = undefined
    this.close()
  }

  dispose() {
    this.cancel()
    if (this.poster)
      this.images.remove(this.poster)
    for (const item of this.items)
      this.images.remove(item.url)
  }

  close() {
    this.stream?.close()
    this.stream = undefined
  }

  rejectPicture(id: string) {
    const item = this.items.find(picture => picture.id === id)
    if (!this.source || this.bad.has(id) || item?.time !== undefined)
      return
    this.cancel()
    this.bad.add(id)
    if (item)
      this.images.remove(item.url)
    this.source = { ...this.source, stills: this.source.stills.filter(image => image.id !== id) }
    if (!this.items.length && !this.source.stills.length)
      this.source = undefined
    if (this.status === 'done')
      this.status = 'loading'
  }

  retry() {
    if (this.retried || this.status !== 'failed')
      return
    this.retried = true
    this.status = 'loading'
    if (this.failed.length) {
      this.targets = this.failed.concat(this.targets ?? [])
      this.failed = []
    }
    if (this.source?.status === 'unavailable')
      this.source = undefined
  }

  async step(ctx: GalleryContext, master: (pickCode: string) => string) {
    const { signal, reduced } = ctx
    if (reduced && (this.input.hasCover || this.poster || this.items.length)) {
      this.status = 'reduced'
      return
    }
    if (!this.source) {
      const result = await this.input.resolve?.(ctx) ?? { stills: [], confirmed: true }
      signal.throwIfAborted()
      const seen = new Set(this.bad)
      const stills = result.stills.filter(({ id }) => {
        if (seen.has(id))
          return false
        seen.add(id)
        return true
      })
      this.source = { ...result, stills }
    }
    const { poster, stills, confirmed, status } = this.source
    if (status) {
      this.status = status === 'budget' ? status : 'failed'
      return
    }
    if (poster && !this.input.hasCover && !this.poster && !this.bad.has(poster.id)) {
      const blob = await loadImage(poster, ctx)
      signal.throwIfAborted()
      if (blob) {
        this.poster = this.images.put(blob, this, () => {
          this.poster = undefined
          this.resumeEvicted()
        })
      }
      else {
        this.bad.add(poster.id)
      }
      return
    }
    const still = stills.find(still => !this.items.some(item => item.id === still.id))
    if (still && this.items.length < 5) {
      const blob = await loadImage(still, ctx)
      signal.throwIfAborted()
      if (blob) {
        this.add({ id: still.id }, blob)
        const order = (item: Picture) => item.time === undefined ? stills.findIndex(s => s.id === item.id) : stills.length
        this.items.sort((a, b) => order(a) - order(b))
      }
      else {
        this.bad.add(still.id)
        this.source = { ...this.source, stills: stills.filter(item => item !== still) }
        if (!this.items.length && !this.source.stills.length)
          this.source = undefined
      }
      return
    }
    if (!confirmed || this.items.length >= 5 || !this.input.pickCode) {
      this.status = confirmed ? 'done' : 'unconfirmed'
      return
    }
    if (!this.stream) {
      const stream = await openFrames(master(this.input.pickCode), ctx.read, signal)
      if (signal.aborted) {
        stream.close()
        signal.throwIfAborted()
      }
      this.stream = stream
      this.targets ??= frameTargets(stream.duration, 5 - stills.length)
    }
    await this.capture(ctx, this.stream)
  }

  fail(error: unknown) {
    if (error instanceof NoTranscode || (error instanceof GalleryReadError && error.code === 'unsafe'))
      this.status = 'unavailable'
    else if (error instanceof GalleryReadError && error.code === 'budget')
      this.status = 'budget'
    else
      this.status = 'failed'
  }

  private async capture(ctx: GalleryContext, stream: Awaited<ReturnType<typeof openFrames>>) {
    const target = this.targets?.[0]
    if (target !== undefined) {
      try {
        const frame = await ctx.decode(() => stream.capture(target, ctx.read, ctx.signal))
        ctx.signal.throwIfAborted()
        if (!this.items.some(item => item.time === frame.time || item.fingerprint === frame.fingerprint))
          this.add({ id: `frame:${frame.time}`, time: frame.time, target, fingerprint: frame.fingerprint }, frame.blob)
      }
      catch (error) {
        ctx.signal.throwIfAborted()
        if (error instanceof GalleryReadError && (['budget', 'unsafe'].includes(error.code) || [401, 403, 429].includes(error.status ?? 0)))
          throw error
        this.failed.push(target)
      }
      this.targets?.shift()
    }
    if (!this.targets?.length)
      this.status = this.failed.length ? 'failed' : 'done'
  }

  private add(picture: Omit<Picture, 'url'>, blob: Blob) {
    const url = this.images.put(blob, this, () => {
      this.items = this.items.filter(item => item.url !== url)
      if (picture.target !== undefined)
        this.targets?.push(picture.target)
      this.resumeEvicted()
    })
    this.items.push({ ...picture, url })
    this.items.sort((a, b) => (a.time ?? -1) - (b.time ?? -1))
  }

  private resumeEvicted() {
    if (this.status === 'done' || this.status === 'reduced')
      this.status = 'loading'
  }
}
