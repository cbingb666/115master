import type { FrameRequest } from './frames'
import type { GalleryImages } from './images'
import type { GalleryContext, GalleryImage, GalleryPicture, GalleryRow, GallerySource, GallerySources, GalleryState } from './types'
import type { VideoCoverRaw } from '@/hooks/useVideoCover'
import { Core } from '@115master/drive115'
import { getVideoCoversFromCache, saveVideoCover } from '@/hooks/useVideoCover/cache'
import { getCoverCacheGeneration } from '@/hooks/useVideoCover/memory'
import { fingerprint, frameRequests, NoTranscode, openFrames } from './frames'
import { loadImage } from './images'
import { GalleryReadError } from './read'

interface Picture extends GalleryPicture {
  fingerprint?: string
  target?: FrameRequest
}

/** 资料查询在 meta 中返回退避时间，图片与视频读取则直接抛出错误。 */
function retryDeadline(value: unknown) {
  if (value && typeof value === 'object' && 'retryAt' in value && typeof value.retryAt === 'number')
    return value.retryAt
}

/** 同一目录快照、许可及文件版本共用进度。 */
export class PreviewRow<Meta> {
  visible = true
  running?: AbortController
  status: GalleryState<Meta>['status'] = 'loading'
  bad = new Set<string>()
  retried = false
  turns = 0
  items: Picture[] = []
  private imageFailure = false
  private videoFailure = false
  private retryAt?: number
  private portraits = new Map<string, string>()
  private poster?: string
  private source?: GallerySource<Meta>
  private stream?: Awaited<ReturnType<typeof openFrames>>
  private targets?: FrameRequest[]
  private failed: FrameRequest[] = []
  private generation = getCoverCacheGeneration()

  constructor(public input: GalleryRow<Meta>, private images: GalleryImages) {}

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
      videoFailure: this.videoFailure,
      retryable: status === 'failed',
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
    if (item) {
      this.images.remove(item.url)
      this.targets = undefined
    }
    this.source = { ...this.source, stills: this.source.stills.filter(image => image.id !== id) }
    if (!this.items.length && !this.source.stills.length)
      this.source = undefined
    if (this.status === 'done')
      this.status = 'loading'
  }

  retry() {
    if (this.status !== 'failed' || (this.retryAt && Date.now() < this.retryAt))
      return false
    this.retryAt = undefined
    this.retried = true
    this.imageFailure = false
    this.videoFailure = false
    this.status = 'loading'
    if (this.failed.length) {
      this.targets = this.failed.concat(this.targets ?? [])
      this.failed = []
    }
    if (this.source?.status === 'unavailable')
      this.source = undefined
    return true
  }

  async step(ctx: GalleryContext, master: (pickCode: string) => string, sources?: GallerySources) {
    const { signal } = ctx
    if (!this.source) {
      let result: GallerySource<Meta>
      try {
        result = await this.input.resolve?.(ctx) ?? { stills: [], confirmed: true }
      }
      catch (error) {
        signal.throwIfAborted()
        result = { stills: [], confirmed: false, status: 'unavailable' }
        this.retryAt = retryDeadline(error)
      }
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
    if (status)
      this.retryAt ??= retryDeadline(this.source.meta)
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
      this.finish()
      return
    }
    const { pickCode, duration } = this.input
    const open = async () => {
      const stream = await openFrames(master(pickCode), ctx.read, signal, pickCode, sources)
      if (signal.aborted) {
        stream.close()
        signal.throwIfAborted()
      }
      this.stream = stream
      return stream
    }
    if (!this.stream) {
      const seconds = duration && duration > 0 && Number.isFinite(duration) ? duration : (await open()).duration
      signal.throwIfAborted()
      if (!this.targets) {
        const missing = 5 - this.items.length
        const candidates = frameRequests(seconds, this.items.some(item => item.time !== undefined) ? 5 : missing)
        this.targets = candidates.filter(target => !this.items.some(item => item.target?.percent === target.percent)).slice(0, missing)
      }
      if (this.input.sha1) {
        await this.restoreFrames(ctx, this.targets)
        signal.throwIfAborted()
        if (!this.targets.length) {
          this.finish()
          return
        }
      }
    }
    await this.capture(ctx, this.stream ?? await open())
  }

  fail(error: unknown) {
    if (error instanceof NoTranscode) {
      this.finish()
      return
    }
    this.videoFailure = !!this.input.pickCode
    const blocked = error instanceof Core.Drive115Error && (error.action === 'relogin' || error.action === 'verify')
    const limited = error instanceof Core.Drive115Error && error.code === Core.Drive115ErrorCode.RateLimited
    const deadline = limited ? Date.now() + Math.max(60000, error.retryAfterMs ?? 0) : retryDeadline(error)
    if (deadline)
      this.retryAt = Math.max(this.retryAt ?? 0, deadline)
    if (blocked || (error instanceof GalleryReadError && (error.code === 'unsafe' || [401, 403].includes(error.status ?? 0))))
      this.status = 'unavailable'
    else
      this.status = 'failed'
  }

  private async load(image: GalleryImage, ctx: GalleryContext) {
    try {
      return await loadImage(image, ctx)
    }
    catch (error) {
      ctx.signal.throwIfAborted()
      if (!this.input.pickCode)
        throw error
      this.imageFailure = true
      this.retryAt = retryDeadline(error)
      return null
    }
  }

  private async restoreFrames(ctx: GalleryContext, targets: FrameRequest[]) {
    const cached = await getVideoCoversFromCache(this.input.sha1, targets.map(target => target.seekTime))
    for (const target of [...targets]) {
      ctx.signal.throwIfAborted()
      const cover = cached.get(target.seekTime)
      if (!cover || this.generation !== getCoverCacheGeneration())
        continue
      const hash = await ctx.decode(async () => {
        const bitmap = await createImageBitmap(cover.blob)
        bitmap.close()
        return fingerprint(cover.blob)
      }).catch(() => undefined)
      ctx.signal.throwIfAborted()
      if (hash && this.generation === getCoverCacheGeneration() && this.addFrame(target, cover, hash))
        targets.splice(targets.indexOf(target), 1)
    }
  }

  private addFrame(target: FrameRequest, { frameTime: time, blob }: VideoCoverRaw, hash: string) {
    if (this.items.some(item => item.time === time || item.fingerprint === hash))
      return false
    this.add({ id: `frame:${time}`, time, target, fingerprint: hash }, blob)
    return true
  }

  private async capture(ctx: GalleryContext, stream: Awaited<ReturnType<typeof openFrames>>) {
    const target = this.targets?.[0]
    if (target !== undefined) {
      try {
        const time = stream.duration * target.percent / 100
        const frame = await ctx.decode(() => stream.capture(time, ctx.read, ctx.signal))
        const hash = await fingerprint(frame.blob)
        ctx.signal.throwIfAborted()
        if (this.addFrame(target, frame, hash))
          saveVideoCover(this.input.sha1, { ...frame, seekTime: target.seekTime }, this.generation)
      }
      catch (error) {
        ctx.signal.throwIfAborted()
        if (error instanceof GalleryReadError && (error.code === 'cache' || error.code === 'unsafe' || [401, 403, 429].includes(error.status ?? 0)))
          throw error
        this.failed.push(target)
      }
      this.targets?.shift()
    }
    if (!this.targets?.length)
      this.finish()
  }

  private finish() {
    this.videoFailure = this.failed.length > 0
    this.status = this.videoFailure || this.imageFailure || this.source?.status === 'unavailable' ? 'failed' : 'done'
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
