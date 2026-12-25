import type { Share } from '@115master/drive115'
import type { Rating } from '@115master/movie-source/model'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { GalleryPicture, GalleryRowData } from './gallery'
import { DEFAULT_PORTRAIT_LIMIT, getPrimaryRating } from '@115master/movie-source/model'
import { Button, Dialog, FileName } from '@115master/ui'
import { format } from '@115master/utils'
import { useTimeout, useTimeoutFn } from '@vueuse/core'
import { computed, defineComponent, nextTick, shallowRef, watch } from 'vue'
import { useOptionalRouter } from '@/app/optionalRouter'
import { useFileBrowserRuntime } from '@/components/FileBroswer/runtime'
import FileIcon from '@/components/FileIcon/FileIcon'
import FileRating from '@/components/FileRating/FileRating'
import { FileTag } from '@/components/FileTag'
import { useDragScroll } from '@/hooks/useDragScroll'
import { I, Icon } from '@/icons'
import { isUntranscodedVideo } from '@/transcode/videoState'
import { normalizeFileScore } from '@/utils/fileScore'
import { getFilesItemId } from '@/utils/filesItem'
import FileKindIcon from './FileKindIcon'
import FileVideoProgress from './FileVideoProgress'
import { galleryBaseName } from './gallery'
import { getFileItemMediaRuntime } from './mediaRuntime'
import './gallery.css'

function pictureLabel(picture: GalleryPicture, index: number) {
  return picture.seconds === undefined ? `剧照 ${index + 1}` : `截帧 ${format.durationFromSeconds(picture.seconds)}`
}

function filmRating(rating: Rating | undefined) {
  return rating ? `${rating.name.trim()} ${rating.value}/${rating.max}` : undefined
}

export default defineComponent({
  name: 'GalleryRow',
  props: {
    data: { type: Object as PropType<Share.Entity.FilesItem>, required: true },
    gallery: { type: Object as PropType<GalleryRowData>, default: () => ({}) },
    pathSelect: Boolean,
    history: Boolean,
    actressUrl: String,
    selectMode: Boolean,
    checked: Boolean,
    onSelect: { type: Function as PropType<(event: MouseEvent) => void>, required: true },
  },
  slots: Object as SlotsType<{
    cover: (content: VNodeChild) => VNodeChild
    name: (options: { content: VNodeChild }) => VNodeChild
    status: () => VNodeChild
    badges?: () => VNodeChild
  }>,
  setup(props, { slots }) {
    const router = useOptionalRouter()
    const media = getFileItemMediaRuntime()
    const offsite = useFileBrowserRuntime()?.offsite === true
    const filename = computed(() => props.gallery.filename ?? galleryBaseName(props.data))
    const episodeStart = computed(() => {
      if (props.data.fc)
        return /s\d+[ ._-]*e\d+|(?<![a-z\d])(?:ep?\d+|\d{1,2}x\d{1,3})|(?:第\d+季)?第\d+集/i.exec(filename.value)?.index
    })
    const emptyPictures = computed<readonly GalleryPicture[]>(() => [])
    const { pictures, open, fail } = media
      ? media.useFilmGallery(() => props.gallery, () => props.gallery.movie?.title || filename.value)
      : { pictures: emptyPictures, open: () => {}, fail: () => {} }
    const emptyAvatars = shallowRef<Readonly<Record<string, string | undefined>>>(Object.create(null))
    const avatars = media?.useActressAvatars(() => props.gallery.movie?.actors?.slice(0, DEFAULT_PORTRAIT_LIMIT)
      .filter(actor => !props.gallery.actorPortraits?.get(actor.name))
      .map(actor => actor.name) ?? []) ?? emptyAvatars
    const failedCover = shallowRef<string[]>([])
    const strip = shallowRef<HTMLElement>()
    useDragScroll(strip, { ignoreInteractive: false })
    const retrying = shallowRef(false)
    const retryPrefix = shallowRef<string[]>()
    const press = shallowRef<{ pointerId: number, order: string[], target: HTMLElement }>()
    /** pointerup 后触摸设备可能延迟合成 click。没有 click 时也要释放本次按压。 */
    const release = useTimeoutFn(endPress, 500, { immediate: false })
    /** 调度器同步返回，补图由 loading 反映。即使立即完成，也让连点落在原按钮上。 */
    const { ready: holdElapsed, start: holdRetry } = useTimeout(500, { controls: true, immediate: false })
    watch([holdElapsed, retrying, () => props.gallery.loading, press], ([elapsed, pending, loading, pressed]) => {
      if (!retryPrefix.value || !elapsed || pending || loading || pressed)
        return
      const focused = document.activeElement
      retryPrefix.value = undefined
      /** 按时间重排会移动已聚焦的早帧，浏览器可能将焦点退回 body。 */
      if (focused instanceof HTMLElement && strip.value?.contains(focused)) {
        void nextTick(() => {
          if (focused.isConnected && document.activeElement === document.body)
            focused.focus({ preventScroll: true })
        })
      }
    })
    const detailsOpen = shallowRef(false)
    const remaining = shallowRef(0)
    watch([() => props.gallery.signal, () => getFilesItemId(props.data)], () => {
      detailsOpen.value = false
      endPress()
      retryPrefix.value = undefined
    })
    watch(() => props.gallery.message || props.gallery.onRetry, (failure) => {
      if (!failure)
        detailsOpen.value = false
    })
    watch([detailsOpen, () => props.gallery.retryAt], ([open, deadline], _, cleanup) => {
      remaining.value = 0
      if (!open || !deadline)
        return
      let timer: ReturnType<typeof setTimeout>
      function tick() {
        const delay = deadline! - Date.now()
        remaining.value = Math.max(0, Math.ceil(delay / 1000))
        if (delay > 0)
          timer = setTimeout(tick, Math.min(1000, delay))
      }
      tick()
      cleanup(() => clearTimeout(timer))
    }, { flush: 'sync' })
    const cover = computed(() => {
      const ready = pictures.value.slice(0, 5).filter(picture => picture.src && !failedCover.value.includes(picture.src))
      // 刮削主海报优先替换 115 默认视频截图，加载中、无海报或海报失效时自动兜底展示 file.u
      return [props.actressUrl, props.gallery.poster, props.data.u].find(url => url && !failedCover.value.includes(url))
        || ready.find(picture => picture.seconds !== undefined)?.src || ready[0]?.src
    })
    const inline = computed(() => {
      const ready = pictures.value.slice(0, 5).filter(item => item.src)
      const order = press.value?.order ?? retryPrefix.value
      if (!order)
        return ready
      /** 按住期间只追加新图，打开时仍按图集的实时顺序定位。失效的图不保留。 */
      const rank = new Map(order.map((id, i) => [id, i]))
      return ready.sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length))
    })
    const selection = computed(() => `${props.checked ? '取消选择' : '选择'} ${props.data.n}`)

    watch([strip, inline], ([element], [previous]) => {
      if (press.value && !press.value.target.isConnected)
        endPress()
      // 仅在图带挂载时恢复位置，避免按压或补图时用旧快照覆盖手动滚动。
      if (element && element !== previous && props.gallery.scrollLeft)
        element.scrollLeft = props.gallery.scrollLeft
    }, { flush: 'post' })

    function endPress() {
      release.stop()
      press.value = undefined
    }

    function startPress(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0)
        return
      const target = (event.target as Element).closest<HTMLElement>('button')
      if (!target)
        return
      release.stop()
      press.value = { pointerId: event.pointerId, order: inline.value.map(item => item.id), target }
      target.setPointerCapture?.(event.pointerId)
    }

    function waitForClick(event: PointerEvent) {
      if (event.pointerId === press.value?.pointerId)
        release.start()
    }

    /** 触摸结束时，原图可能因撤权消失，合成点击却会重新命中下方的行。 */
    function touchEnd(event: TouchEvent) {
      if (!event.cancelable)
        return
      const target = event.currentTarget as HTMLElement
      if (target.isConnected) {
        const touch = event.changedTouches[0]
        if (!press.value || !touch || target.contains(document.elementFromPoint(touch.clientX, touch.clientY)))
          return
      }
      event.preventDefault()
      endPress()
    }

    function finishClick(event: MouseEvent) {
      event.stopPropagation()
      const current = press.value
      endPress()
      if (!current || !event.detail)
        return true
      /** 指针捕获保证行外松开也能清理，但拖出控件时不能激活它。 */
      const { left, right, top, bottom } = current.target.getBoundingClientRect()
      return event.currentTarget === current.target && event.clientX >= left && event.clientX <= right
        && event.clientY >= top && event.clientY <= bottom
    }

    function activate(event: MouseEvent, action?: () => void) {
      if (!finishClick(event))
        return
      // 列表会跳过原生按钮。以行点击传递修饰键，复用同一选区和连选锚点。
      if (props.pathSelect)
        action?.()
      else if (props.selectMode || event.ctrlKey || event.metaKey || event.shiftKey)
        props.onSelect(new MouseEvent('click', event))
      else
        action?.()
    }

    async function retry(event: MouseEvent) {
      event.stopPropagation()
      if (!detailsOpen.value || !props.gallery.onRetry || (props.gallery.retryAt ?? 0) > Date.now()
        || props.gallery.signal?.aborted || retryPrefix.value !== undefined) {
        return
      }
      detailsOpen.value = false
      holdRetry()
      /** 补图占位会让图带重新吸附，保留当前滚动位置。 */
      const element = strip.value
      const left = element?.scrollLeft
      retryPrefix.value = inline.value.map(item => item.id)
      if (element && left)
        void nextTick(() => { element.scrollLeft = left })
      retrying.value = true
      try {
        await props.gallery.onRetry?.()
      }
      finally {
        retrying.value = false
      }
    }

    function thumbnail(picture: GalleryPicture) {
      const { gallery } = props
      const index = pictures.value.indexOf(picture)
      const extra = index === 4 && pictures.value.length > 5 ? pictures.value.length - 5 : 0
      const label = [filename.value, pictureLabel(picture, index), gallery.incomplete ? '还有更多' : extra ? `还有 ${extra} 张` : ''].join(' ')
      return (
        <button
          key={picture.id}
          type="button"
          data-gallery-image={picture.id}
          data-gallery-picture=""
          onTouchend={touchEnd}
          aria-label={props.selectMode ? selection.value : label}
          onClick={event => activate(event, () => open(index, event.currentTarget as HTMLElement))}
        >
          <img src={picture.src} alt="" draggable={false} onError={() => fail(picture)} />
          {picture.seconds !== undefined && <time>{format.durationFromSeconds(picture.seconds)}</time>}
          {gallery.incomplete && index === 4
            ? <b>还有更多</b>
            : extra > 0 && (
              <b>
                +
                {extra}
              </b>
            )}
        </button>
      )
    }

    function resetHint() {
      if (remaining.value)
        return `请等待 ${remaining.value} 秒后再重置。`
      if (props.gallery.onRetry)
        return '重置只会重新获取当前文件失败的资料或预览，保留已加载的图片。'
      return props.gallery.loading ? '预览仍在加载，请稍候。' : '当前无法重置，请检查访问权限后刷新页面。'
    }

    function warning() {
      const { gallery } = props
      const busy = retryPrefix.value !== undefined
      if (!busy && !gallery.onRetry && !gallery.message)
        return
      const label = busy ? '正在重试' : [gallery.message, '查看错误详情'].filter(Boolean).join('，')
      return (
        <div
          class="gallery-warning text-warning"
          onPointerdown={(event) => {
            event.stopPropagation()
            startPress(event)
          }}
          onPointercancel={endPress}
          onPointerup={waitForClick}
          onLostpointercapture={waitForClick}
          onTouchend={touchEnd}
          onMousedown={event => event.stopPropagation()}
          onClick={event => event.stopPropagation()}
        >
          <Button
            data-gallery-control="retry"
            variant="ghost"
            size="sm"
            shape="circle"
            class="aria-disabled:cursor-wait aria-disabled:opacity-50 pointer-coarse:size-11"
            aria-disabled={busy}
            title={label}
            aria-label={label}
            aria-haspopup="dialog"
            onClick={(event) => {
              if (finishClick(event) && !busy)
                detailsOpen.value = true
            }}
          >
            <Icon name={I.STATUS_ERROR} size="sm" aria-hidden="true" />
          </Button>
          {detailsOpen.value && (
            <Dialog open title="长廊错误详情" size="sm" onUpdate:open={open => detailsOpen.value = open}>
              {{
                default: () => (
                  <div class="flex flex-col gap-3 text-sm">
                    <p class="font-medium">{gallery.message}</p>
                    {gallery.detail && <p class="wrap-anywhere">{gallery.detail}</p>}
                    <p class="ui-text-muted">{resetHint()}</p>
                  </div>
                ),
                actions: () => (
                  <>
                    <Button variant="ghost" onClick={() => detailsOpen.value = false}>取消</Button>
                    <Button data-gallery-reset="" color="primary" disabled={!gallery.onRetry || !!remaining.value || busy} onClick={retry}>重置</Button>
                  </>
                ),
              }}
            </Dialog>
          )}
        </div>
      )
    }

    function frames() {
      const { gallery } = props
      const visible = inline.value
      const waiting = Math.max(0, Math.min(gallery.loading ?? 0, 5 - visible.length))
      if (!visible.length && !waiting && !gallery.incomplete)
        return
      return (
        <div
          ref={strip}
          class="drag-scroll"
          onPointerdown={startPress}
          onPointercancel={endPress}
          onPointerup={waitForClick}
          onLostpointercapture={waitForClick}
          onClick={event => press.value && finishClick(event)}
          data-gallery-strip=""
          role="group"
          aria-label="本片图集"
          aria-busy={waiting > 0}
          onScroll={event => gallery.onScroll?.((event.currentTarget as HTMLElement).scrollLeft)}
        >
          {visible.map(thumbnail)}
          {Array.from({ length: waiting }, (_, i) => <span key={visible.length + i} class="skeleton" aria-hidden="true" />)}
          {gallery.incomplete && visible.length < 5 && <span>还有更多</span>}
        </div>
      )
    }

    function filmInfo() {
      const { gallery } = props
      const movie = gallery.movie
      const title = movie?.title
      const year = movie?.year ?? movie?.premiered?.slice(0, 4)
      const source = gallery.source
      const genres = (movie?.genres?.length ? movie.genres : movie?.tags)?.map(item => item.name).filter(Boolean)
      const plot = movie?.plot ?? movie?.outline
      const actors = movie?.actors
      const rating = filmRating(getPrimaryRating(movie))
      const heading = title || year || source
      if (!heading && !actors?.length && !genres?.length && !rating) {
        if (!gallery.reserveFilm)
          return
        return (
          <div class="gallery-film" aria-hidden="true">
            {(!gallery.pictures || !!gallery.loading) && <span class="skeleton h-5 w-2/3" />}
          </div>
        )
      }
      return (
        <div class="gallery-film" role="group" aria-label="影片信息">
          {!!heading && (
            <div class="gallery-head">
              {title && <span class="truncate" title={plot || title}>{title}</span>}
              {!!year && <small>{year}</small>}
              {source && <small class="gallery-source">{source}</small>}
            </div>
          )}
          <div class="gallery-details">
            <div class="gallery-badges">
              {actors?.map(({ name }, index) => {
                const url = gallery.actorPortraits?.get(name) || avatars.value[name]
                return (
                  <span key={`${index}-${name}`} title={name}>
                    {url && !failedCover.value.includes(url)
                      ? <img alt={name} src={url} draggable={false} class="size-6 shrink-0 rounded-full object-cover object-top" onError={() => failedCover.value = [...failedCover.value, url]} />
                      : <span class="bg-base-content/10 grid size-6 shrink-0 place-items-center rounded-full" aria-hidden="true">{Array.from(name)[0]}</span>}
                    {name}
                  </span>
                )
              })}
            </div>
            <div class="gallery-facts ui-text-muted">
              {!!genres?.length && <span>{genres.join(' / ')}</span>}
              {rating && <span class="gallery-rating" title="影片评分（只读）">{rating}</span>}
            </div>
          </div>
        </div>
      )
    }

    function badges() {
      const { data } = props
      const score = normalizeFileScore(data.score)
      return (
        <div class="gallery-badges">
          {data.is_top === 1 && (
            <span>
              <span class="gallery-badge-icon text-primary"><Icon name={I.TOP_SOLID} /></span>
              已置顶
            </span>
          )}
          {Number(data.m) === 1 && (
            <span>
              <span class="gallery-badge-icon text-primary"><Icon name={I.BOOKMARK_FILL} /></span>
              已收藏
            </span>
          )}
          {score > 0 && <span title={`个人评分 ${score} 星`}><FileRating score={score} size="xs" /></span>}
          {!props.pathSelect && data.fl?.map(tag => (
            <FileTag
              key={tag.id}
              as="button"
              data-file-tag=""
              color={tag.color}
              aria-label={props.selectMode ? selection.value : `筛选标签：${tag.name}`}
              onClick={event => activate(event, () => void router?.push({ name: 'drive', query: { tags: tag.id } }))}
            >
              {tag.name}
            </FileTag>
          ))}
          {slots.badges?.()}
        </div>
      )
    }

    return () => {
      const { data, gallery } = props
      const src = cover.value
      const avatar = src && src === props.actressUrl
      const duration = data.play_long > 0 ? format.durationFromSeconds(data.play_long) : undefined
      const size = Number(data.s) > 0 ? format.fileSize(Number(data.s)) : undefined
      const name = filename.value
      const start = episodeStart.value
      const displayedName = start
        ? (
            <span class="app-file-name gallery-episode flex overflow-hidden" dir="auto" title={data.n} aria-label={name}>
              <span class="min-w-0 truncate">{name.slice(0, start)}</span>
              <bdi class="max-w-full shrink-0">
                <FileName name={name.slice(start)} title={false} />
              </bdi>
            </span>
          )
        : <FileName name={name} title={data.n} directory={!data.fc} />
      const film = gallery.movie?.title
      const secondary = film || gallery.reserveFilm
      const video = props.history || (data.fc === 1 && data.iv === 1)
      const stripContent = frames()
      const watched = data.current_time > 0 && duration ? format.durationFromSeconds(Math.min(data.current_time, data.play_long)) : undefined
      const showProgress = video && !props.history && !props.pathSelect && !src && !stripContent && gallery.pictures !== undefined && watched
      const untranscoded = !props.history && data.vdi === 0 && isUntranscodedVideo(data) && !pictures.value.some(item => item.seconds !== undefined)
      return (
        <>
          {slots.cover(avatar
            ? <img key={src} src={src} alt={data.n} class="aspect-square h-full max-w-full rounded-full object-cover object-top" draggable={false} onError={() => failedCover.value = [...failedCover.value, src]} />
            : src
              ? (
                  <>
                    <img class="gallery-blur" loading="lazy" draggable={false} src={src} alt="" />
                    <img key={src} class="gallery-art" loading="lazy" draggable={false} src={src} alt="" onError={() => { failedCover.value = [...failedCover.value, src] }} />
                  </>
                )
              : offsite
                ? <FileIcon data={data} fill grab={false} />
                : <FileKindIcon data={data} class={video && 'gallery-video-icon'} />)}
          <div class={['gallery-info', video && 'gallery-video']}>
            {filmInfo()}
            <div class="gallery-file" role="group" aria-label="文件信息">
              {slots.name({
                content: (
                  <span class={secondary ? 'flex items-center gap-1.5' : 'gallery-head'}>
                    {secondary && <Icon name={I.DOCUMENT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />}
                    {displayedName}
                  </span>
                ),
              })}
              {badges()}
              <div class="gallery-facts ui-text-muted">
                {(duration || gallery.dimensions || size) && (
                  <span class="gallery-media">{[duration, gallery.dimensions, size].filter(Boolean).join(' · ')}</span>
                )}
                {!!data.t && <span class="gallery-date" title={format.dateTime(data.t)}>{`创建于 ${format.recentDateTime(data.t)}`}</span>}
                {watched && (
                  <span class="sr-only">
                    已观看
                    {watched}
                  </span>
                )}
                {untranscoded && <span>未转码</span>}
                {slots.status()}
              </div>
            </div>
          </div>
          {warning()}
          {stripContent}
          {showProgress && (
            <div class="gallery-resume ui-text-muted flex items-center gap-3 text-xs tabular-nums" aria-hidden="true">
              <span>{`已看至 ${watched}`}</span>
              <span class="bg-base-content/10 relative h-[3px] min-w-0 flex-1 overflow-hidden rounded-full">
                <FileVideoProgress seconds={data.current_time} duration={data.play_long} />
              </span>
            </div>
          )}
        </>
      )
    }
  },
})
