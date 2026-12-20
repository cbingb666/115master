import type { GalleryImages } from './images'
import type { GalleryContext, GalleryImage, GalleryPicture, GalleryRow, GallerySource, GalleryState } from './types'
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

/** 资料查询在 meta 中返回退避时间，图片与视频读取则直接抛出错误。 */
function retryDeadline(value: unknown) {
  if (value && typeof value === 'object' && 'retryAt' in value && typeof value.retryAt === 'number')
    return value.retryAt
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
  private imageFailure = false
  private retryAt?: number
  private portraits = new Map<string, string>()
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
      portraits: new Map(this.portraits),
      poster: this.poster,
      posterId: source?.poster?.id,
      total: source?.confirmed ? Math.max(source.stills.length, items.length) : undefined,
      bad: new Set(this.bad),
      status,
      retryable: !this.retried && status === 'failed',
      retryAt: this.retryAt,
    }
  }

  resume(input: GalleryRow<Meta>) {
    this.input = input
    this.visible = true
    if (this.poster)
      this.images.touch(this.poster)
    for (const item of this.items)
      this.images.touch(item.url)
  }

  cancel() {
    this.running?.abort()
    this.running = undefined
    this.close()
  }

  dispose() {
    this.cancel()
    for (const url of this.portraits.values())
      this.images.remove(url)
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
    if (this.retried || this.status !== 'failed' || (this.retryAt && Date.now() < this.retryAt))
      return false
    this.retryAt = undefined
    this.retried = true
    this.imageFailure = false
    this.status = 'loading'
    if (this.failed.length) {
      this.targets = this.failed.concat(this.targets ?? [])
      this.failed = []
    }
    if (this.source?.status === 'unavailable')
      this.source = undefined
    return true
  }

  async step(ctx: GalleryContext, master: (pickCode: string) => string) {
    const { signal } = ctx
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
    const { poster, stills, status } = this.source
    if (status === 'budget') {
      this.status = status
      return
    }
    if (status)
      this.retryAt = retryDeadline(this.source.meta)
    if (!this.imageFailure && poster && !this.input.hasCover && !this.poster && !this.bad.has(poster.id)) {
      const blob = await this.load(poster, ctx)
      signal.throwIfAborted()
      if (this.imageFailure)
        return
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
    const portrait = this.source.portraits?.find(image => !this.portraits.has(image.id) && !this.bad.has(image.id))
    if (portrait && !this.imageFailure) {
      try {
        const blob = await loadImage(portrait, ctx)
        signal.throwIfAborted()
        if (blob) {
          const url = this.images.put(blob, this, () => {
            this.portraits.delete(portrait.id)
            this.resumeEvicted()
          })
          this.portraits.set(portrait.id, url)
          return
        }
      }
      catch {
        signal.throwIfAborted()
      }
      this.bad.add(portrait.id)
      return
    }
    const still = stills.find(still => !this.items.some(item => item.id === still.id))
    if (!this.imageFailure && still && this.items.filter(item => item.time === undefined).length < 5) {
      const blob = await this.load(still, ctx)
      signal.throwIfAborted()
      if (this.imageFailure)
        return
      if (blob) {
        const last = this.items[this.items.length - 1]
        if (this.items.length === 5 && last?.time !== undefined)
          this.images.remove(last.url)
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
    if (this.items.length >= 5 || !this.input.pickCode) {
      this.status = status || this.imageFailure ? 'failed' : 'done'
      return
    }
    if (!this.stream) {
      const stream = await openFrames(master(this.input.pickCode), ctx.read, signal)
      if (signal.aborted) {
        stream.close()
        signal.throwIfAborted()
      }
      this.stream = stream
      this.targets ??= frameTargets(stream.duration, 5 - this.items.length)
    }
    await this.capture(ctx, this.stream)
  }

  fail(error: unknown) {
    this.retryAt = retryDeadline(error)
    if (error instanceof NoTranscode || (error instanceof GalleryReadError && error.code === 'unsafe'))
      this.status = 'unavailable'
    else if (error instanceof GalleryReadError && error.code === 'budget')
      this.status = 'budget'
    else
      this.status = 'failed'
  }

  private async load(image: GalleryImage, ctx: GalleryContext) {
    try {
      return await loadImage(image, ctx)
    }
    catch (error) {
      ctx.signal.throwIfAborted()
      if (!this.input.pickCode || (error instanceof GalleryReadError && error.code === 'budget'))
        throw error
      this.imageFailure = true
      this.retryAt = retryDeadline(error)
      return null
    }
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
      this.status = this.failed.length || this.imageFailure || this.source?.status ? 'failed' : 'done'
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
    if (this.status === 'done')
      this.status = 'loading'
  }
}
