import type { FrameRequest } from './frames'
import type { GalleryImages } from './images'
import type { GalleryContext, GalleryImage, GalleryPicture, GalleryRow, GallerySource, GallerySources, GalleryState } from './types'
import type { VideoCoverRaw } from '@/hooks/useVideoCover'
import { Core } from '@115master/drive115'
import { getVideoCoversFromCache, saveVideoCover } from '@/hooks/useVideoCover/cache'
import { getCoverCacheGeneration } from '@/hooks/useVideoCover/memory'
import { failureReason } from '../failure'
import { fingerprint, frameRequests, NoTranscode, openFrames } from './frames'
import { loadImage } from './images'
import { GalleryReadError } from './read'

const FORBIDDEN_STILL_STREAK = 3
const FORBIDDEN_STILL_TOTAL = 5
const P1_STILL_CONCURRENCY = 3
const P1_PORTRAIT_CONCURRENCY = 3

interface Picture extends GalleryPicture {
  fingerprint?: string
  target?: FrameRequest
}

type LoadResult
  = | { status: 'ok', blob: Blob }
    | { status: 'invalid' }
    | { status: 'skipped' }
    | { status: 'failed' }

function isHttpForbidden(error: unknown) {
  return !!error && typeof error === 'object' && 'status' in error && error.status === 403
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
  checkedCache = false
  items: Picture[] = []
  private imageFailure?: string
  private videoDetail?: string
  private videoFailure = false
  private firstError?: { error: unknown }
  private retryAt?: number
  private portraits = new Map<string, string>()
  private poster?: string
  private source?: GallerySource<Meta>
  private stream?: Awaited<ReturnType<typeof openFrames>>
  private targets?: FrameRequest[]
  private failed: FrameRequest[] = []
  private forbiddenStillStreak = 0
  private forbiddenStills = 0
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
      detail: [this.imageFailure, this.videoDetail].filter(Boolean).join('。'),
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
    this.checkedCache = false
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
    // 已拿到影片元数据时绝不清空整行 source 触发整行重刮，仅跳过坏图
    if (!this.items.length && !this.source.stills.length && !this.source.meta)
      this.source = undefined
    if (this.status === 'done')
      this.status = 'loading'
  }

  retry() {
    if (this.status !== 'failed' || (this.retryAt && Date.now() < this.retryAt))
      return false
    this.retryAt = undefined
    this.retried = true
    this.imageFailure = undefined
    this.videoDetail = undefined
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

  /**
   * 刮削期平滑动态调序：
   * - 已完成且有效命中（有元数据、海报或在线剧照且非 unavailable）的行绝对保留，零闪白、零重查；
   * - 仅对未匹配或失败、且所属分类受本次调序影响的行清除 source 标记重新入队（保留已有 115 视频截帧）。
   */
  requeueIfUnmatched(affectedCategories: readonly string[]) {
    if (!this.input.resolve)
      return false
    if (!this.source)
      return this.status === 'loading'
    const meta = this.source.meta as { movie?: unknown, category?: string, status?: string } | undefined
    const hasOnlineStills = this.items.some(item => item.time === undefined)
    const matched = Boolean((meta?.movie || this.poster || hasOnlineStills) && !this.source.status && meta?.status !== 'unavailable')
    if (matched)
      return false
    if (meta?.category && !affectedCategories.includes(meta.category))
      return false
    this.cancel()
    this.source = undefined
    this.retryAt = undefined
    this.imageFailure = undefined
    this.status = 'loading'
    return true
  }

  canPreview() {
    return !!this.input.pickCode && !this.firstError && !this.failed.length
  }

  async restoreFirst(ctx: GalleryContext) {
    const { duration, sha1 } = this.input
    if (sha1 && duration && duration > 0 && Number.isFinite(duration)) {
      await this.restoreFrames(ctx, frameRequests(duration, 1))
      ctx.signal.throwIfAborted()
    }
    this.checkedCache = true
  }

  async step(ctx: GalleryContext, master: (pickCode: string) => string, sources: GallerySources | undefined, firstOnly: boolean) {
    const { signal } = ctx
    if (firstOnly && this.input.pickCode && !this.source) {
      if (!this.checkedCache)
        await this.restoreFirst(ctx)
      signal.throwIfAborted()
      if (!this.items.length) {
        try {
          await this.frames(ctx, master, sources, this.input.pickCode, true)
        }
        catch (error) {
          signal.throwIfAborted()
          // 进入视口后仍可加载剧照，只有需要补帧时才报告取流失败。
          this.firstError = { error }
        }
      }
      return
    }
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
      if (this.source.status)
        this.retryAt ??= retryDeadline(this.source.meta)
      // P0 渐进渲染：拿到元数据后立即退出当前 Turn 刷新 UI（标题/评分/简介先出屏），再加载主海报与 P1 剧照
      if (this.source.meta)
        return
    }
    const { poster, stills, status } = this.source
    if (status)
      this.retryAt ??= retryDeadline(this.source.meta)
    // 刮削获取正式主海报时优先拉取并替换 115 默认视频截图（无海报或加载失败时由 GalleryRow 兜底展示 file.u）
    if (!this.imageFailure && poster && !this.poster && !this.bad.has(poster.id)) {
      const loaded = await this.load(poster, ctx)
      signal.throwIfAborted()
      if (loaded.status === 'failed')
        return
      if (loaded.status === 'ok') {
        this.poster = this.images.put(loaded.blob, this, () => {
          this.poster = undefined
          this.resumeEvicted()
        })
      }
      else {
        this.bad.add(poster.id)
      }
      return
    }
    /** P1 演员头像并行拉取（最多 3 并发），单张失败仅跳过该图 */
    const pendingPortraits = (this.source.portraits ?? [])
      .filter(image => !this.portraits.has(image.id) && !this.bad.has(image.id))
      .slice(0, P1_PORTRAIT_CONCURRENCY)
    if (pendingPortraits.length && !this.imageFailure) {
      await Promise.all(pendingPortraits.map(async (portrait) => {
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
      }))
      signal.throwIfAborted()
      return
    }
    /** P1 剧照加载：首图单张快速出屏，后续最多 3 张并发拉取；单张坏图或 403 仅跳过该图，绝不清空元数据重刮 */
    const loadedStillCount = this.items.filter(item => item.time === undefined).length
    const neededStills = Math.max(0, 5 - loadedStillCount)
    const remainingStills = stills.filter(still => !this.items.some(item => item.id === still.id) && !this.bad.has(still.id))
    if (!this.imageFailure && neededStills > 0 && remainingStills.length) {
      const batchSize = this.items.length === 0 ? 1 : Math.min(P1_STILL_CONCURRENCY, neededStills)
      const batch = remainingStills.slice(0, batchSize)
      const results = await Promise.all(batch.map(async still => ({ still, loaded: await this.load(still, ctx) })))
      signal.throwIfAborted()

      let stopForbidden = false
      const dropped = new Set<GalleryImage>()
      for (const { still, loaded } of results) {
        if (loaded.status === 'failed')
          continue
        if (loaded.status === 'ok') {
          this.forbiddenStillStreak = 0
          const last = this.items[this.items.length - 1]
          if (this.items.length === 5 && last?.time !== undefined)
            this.images.remove(last.url)
          this.add({ id: still.id }, loaded.blob)
        }
        else if (loaded.status === 'skipped') {
          this.bad.add(still.id)
          dropped.add(still)
          this.forbiddenStillStreak++
          this.forbiddenStills++
          if (this.forbiddenStillStreak >= FORBIDDEN_STILL_STREAK || this.forbiddenStills >= FORBIDDEN_STILL_TOTAL)
            stopForbidden = true
        }
        else {
          this.bad.add(still.id)
          dropped.add(still)
        }
      }

      if (this.items.length) {
        const order = (item: Picture) => item.time === undefined ? stills.findIndex(s => s.id === item.id) : stills.length
        this.items.sort((a, b) => order(a) - order(b))
      }

      if (stopForbidden) {
        const loadedIds = new Set(this.items.map(item => item.id))
        for (const item of stills) {
          if (!loadedIds.has(item.id))
            this.bad.add(item.id)
        }
        this.source = { ...this.source, stills: stills.filter(item => loadedIds.has(item.id)) }
      }
      else if (dropped.size) {
        this.source = { ...this.source, stills: stills.filter(item => !dropped.has(item)) }
        // 仅在无任何元数据时才允许回退重查，绝不清空已确认元数据
        if (!this.items.length && !this.source.stills.length && !this.source.meta)
          this.source = undefined
      }
      return
    }
    if (this.items.length >= 5 || !this.input.pickCode) {
      this.finish()
      return
    }
    if (this.firstError) {
      const { error } = this.firstError
      this.firstError = undefined
      throw error
    }
    await this.frames(ctx, master, sources, this.input.pickCode, firstOnly)
  }

  fail(error: unknown) {
    if (error instanceof NoTranscode) {
      this.finish()
      return
    }
    this.videoFailure = !!this.input.pickCode
    const blocked = error instanceof Core.Drive115Error && (error.action === 'relogin' || error.action === 'verify')
    const limited = error instanceof Core.Drive115Error && error.code === Core.Drive115ErrorCode.RateLimited
    const reason = blocked ? '网盘需要重新登录或完成验证' : limited ? '网盘请求过于频繁' : failureReason(error, '无法读取或解码视频，请稍后再试')
    this.videoDetail = `视频预览 · ${reason}`
    const deadline = limited ? Date.now() + Math.max(60000, error.retryAfterMs ?? 0) : retryDeadline(error)
    if (deadline)
      this.retryAt = Math.max(this.retryAt ?? 0, deadline)
    if (blocked || (error instanceof GalleryReadError && (error.code === 'unsafe' || [401, 403].includes(error.status ?? 0))))
      this.status = 'unavailable'
    else
      this.status = 'failed'
  }

  private async frames(ctx: GalleryContext, master: (pickCode: string) => string, sources: GallerySources | undefined, pickCode: string, firstOnly: boolean) {
    const { signal } = ctx
    const { duration } = this.input
    const open = async () => {
      const stream = await openFrames(master(pickCode), ctx.read, signal, pickCode, sources)
      if (signal.aborted) {
        stream.close()
        signal.throwIfAborted()
      }
      this.stream = stream
      return stream
    }
    if (!this.stream || !this.targets) {
      const seconds = duration && duration > 0 && Number.isFinite(duration) ? duration : (this.stream ?? await open()).duration
      signal.throwIfAborted()
      if (!this.targets) {
        const missing = 5 - this.items.length
        const candidates = frameRequests(seconds, 5 - this.items.filter(item => item.time === undefined).length)
        this.targets = candidates.filter(target => !this.items.some(item => item.target?.percent === target.percent)).slice(0, missing)
      }
      if (this.input.sha1 && (!firstOnly || !duration)) {
        const targets = firstOnly ? this.targets.slice(0, 1) : this.targets
        await this.restoreFrames(ctx, targets)
        signal.throwIfAborted()
        if (firstOnly && !targets.length) {
          this.targets.shift()
          return
        }
        if (!this.targets.length) {
          this.finish()
          return
        }
      }
    }
    await this.capture(ctx, this.stream ?? await open())
    if (firstOnly && this.items.length)
      this.targets = undefined
  }

  private async load(image: GalleryImage, ctx: GalleryContext): Promise<LoadResult> {
    try {
      const blob = await loadImage(image, ctx)
      return blob ? { status: 'ok', blob } : { status: 'invalid' }
    }
    catch (error) {
      ctx.signal.throwIfAborted()
      if (this.source?.confirmed && image.online && isHttpForbidden(error))
        return { status: 'skipped' }
      this.imageFailure = `${image.source ?? '预览'}配图 · ${failureReason(error)}`
      const deadline = retryDeadline(error)
      if (deadline)
        this.retryAt = Math.max(this.retryAt ?? 0, deadline)
      return { status: 'failed' }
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
        this.videoDetail = `视频截帧 · ${failureReason(error, '未能提取部分画面，请稍后再试')}`
        this.failed.push(target)
      }
      this.targets?.shift()
    }
    if (!this.targets?.length)
      this.finish()
  }

  private finish() {
    this.videoFailure = this.failed.length > 0
    this.status = this.videoFailure || !!this.imageFailure || this.source?.status === 'unavailable' ? 'failed' : 'done'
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
