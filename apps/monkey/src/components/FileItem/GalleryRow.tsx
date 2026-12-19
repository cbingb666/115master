import type { Share } from '@115master/drive115'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { GalleryRowData } from './gallery'
import { FileName } from '@115master/ui'
import { format } from '@115master/utils'
import { useTimeout } from '@vueuse/core'
import { computed, defineComponent, inject, shallowRef, watch } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import FileRating from '@/components/FileRating/FileRating'
import { FileTag } from '@/components/FileTag'
import { pictureLabel, useFilmGallery } from '@/components/ImagePreviewer/useFilmGallery'
import { I, Icon } from '@/icons'
import { isUntranscodedVideo } from '@/transcode'
import { normalizeFileScore } from '@/utils/fileScore'
import FileKindIcon from './FileKindIcon'
import { galleryBaseName } from './gallery'
import './gallery.css'

function filmRating(rating: GalleryRowData['rating']) {
  const name = rating?.name.trim()
  if (!rating || !name || /^nfo$/i.test(name) || !Number.isFinite(rating.max) || rating.max <= 0
    || !Number.isFinite(rating.value) || rating.value < 0 || rating.value > rating.max) {
    return
  }
  return `${name} ${rating.value}/${rating.max}`
}

export default defineComponent({
  name: 'GalleryRow',
  props: {
    data: { type: Object as PropType<Share.Entity.FilesItem>, required: true },
    gallery: { type: Object as PropType<GalleryRowData>, default: () => ({}) },
    selectMode: Boolean,
    checked: Boolean,
    onSelect: { type: Function as PropType<(event: MouseEvent) => void>, required: true },
  },
  slots: Object as SlotsType<{
    cover: (content: VNodeChild) => VNodeChild
    name: (options: { content: VNodeChild }) => VNodeChild
    status: () => VNodeChild
  }>,
  setup(props, { slots }) {
    const router = inject(routerKey, applicationRouter)
    const filename = computed(() => props.gallery.filename ?? galleryBaseName(props.data))
    const episodeStart = computed(() => {
      if (props.data.fc)
        return /s\d+[ ._-]*e\d+|(?<![a-z\d])(?:ep?\d+|\d{1,2}x\d{1,3})|(?:第\d+季)?第\d+集/i.exec(filename.value)?.index
    })
    const { pictures, open, fail } = useFilmGallery(() => props.gallery, () => props.gallery.title || filename.value)
    const failedCover = shallowRef<string[]>([])
    const strip = shallowRef<HTMLElement>()
    const retrying = shallowRef(false)
    const retryPosition = shallowRef<number>()
    /** 调度器同步返回，补图由 loading 反映。即使立即完成，也让连点落在原按钮上。 */
    const { ready: holdElapsed, start: holdRetry } = useTimeout(500, { controls: true, immediate: false })
    watch([holdElapsed, retrying, () => props.gallery.loading], ([elapsed, pending, loading]) => {
      if (elapsed && !pending && !loading)
        retryPosition.value = undefined
    })
    watch(() => props.gallery.signal, () => {
      retryPosition.value = undefined
    })
    const coolingDown = shallowRef(false)
    watch(() => props.gallery.retryAt, (deadline, _, cleanup) => {
      const delay = (deadline ?? 0) - Date.now()
      coolingDown.value = delay > 0
      if (delay > 0) {
        const timer = setTimeout(() => coolingDown.value = false, delay)
        cleanup(() => clearTimeout(timer))
      }
    }, { immediate: true })
    const cover = computed(() => {
      const ready = pictures.value.slice(0, 5).filter(picture => picture.src && !failedCover.value.includes(picture.src))
      return [props.data.u, props.gallery.poster].find(url => url && !failedCover.value.includes(url))
        || ready.find(picture => picture.seconds !== undefined)?.src || ready[0]?.src
    })
    const inline = computed(() => pictures.value.slice(0, 5).filter(item => item.src))
    const selection = computed(() => `${props.checked ? '取消选择' : '选择'} ${props.data.n}`)

    watch([strip, () => inline.value.length], ([element]) => {
      if (element && props.gallery.scrollLeft)
        element.scrollLeft = props.gallery.scrollLeft
    }, { flush: 'post' })

    function activate(event: MouseEvent, action: () => void) {
      event.stopPropagation()
      // 列表会跳过原生按钮。以行点击传递修饰键，复用同一选区和连选锚点。
      if (props.selectMode || event.ctrlKey || event.metaKey || event.shiftKey)
        props.onSelect(new MouseEvent('click', event))
      else
        action()
    }

    async function retry() {
      if (coolingDown.value)
        return
      holdRetry()
      if (retryPosition.value !== undefined)
        return
      retryPosition.value = inline.value.length
      retrying.value = true
      try {
        await props.gallery.onRetry?.()
      }
      finally {
        retrying.value = false
      }
    }

    function frames() {
      const { gallery } = props
      const visible = inline.value
      const waiting = Math.max(0, Math.min(gallery.loading ?? 0, 5 - visible.length))
      const position = props.selectMode ? undefined : retryPosition.value
      const busy = position !== undefined
      const showRetry = busy || (!props.selectMode && gallery.onRetry && !waiting)
      if (!visible.length && !waiting && !gallery.message && !showRetry && !gallery.incomplete)
        return
      return (
        <div
          ref={strip}
          data-gallery-strip=""
          role="group"
          aria-label="本片图集"
          aria-busy={waiting > 0}
          onScroll={event => gallery.onScroll?.((event.currentTarget as HTMLElement).scrollLeft)}
        >
          {visible.map((picture, i) => {
            const index = pictures.value.indexOf(picture)
            const extra = index === 4 && pictures.value.length > 5 ? pictures.value.length - 5 : 0
            const label = [filename.value, pictureLabel(picture, index), gallery.incomplete ? '还有更多' : extra ? `还有 ${extra} 张` : ''].join(' ')
            return (
              <button
                key={picture.id}
                class={busy && i >= position ? 'order-last' : undefined}
                type="button"
                data-gallery-image={picture.id}
                data-gallery-picture=""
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
          })}
          {Array.from({ length: waiting }, (_, i) => <span key={i} class={['skeleton', busy && 'order-last']} aria-hidden="true" />)}
          {gallery.incomplete && visible.length < 5 && <span>还有更多</span>}
          {(busy || gallery.message) && (
            <span class={showRetry ? 'w-[7em] shrink-0' : undefined} role="status">
              {busy ? '正在重试…' : gallery.message}
            </span>
          )}
          {showRetry && (
            <button
              class="text-primary shrink-0 cursor-pointer aria-disabled:cursor-wait aria-disabled:opacity-50"
              type="button"
              disabled={coolingDown.value}
              aria-disabled={busy || coolingDown.value}
              aria-label={busy ? '正在重试' : undefined}
              onClick={retry}
            >
              重试
            </button>
          )}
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
              <Icon name={I.TOP_SOLID} class="text-primary" />
              已置顶
            </span>
          )}
          {Number(data.m) === 1 && (
            <span>
              <Icon name={I.BOOKMARK_FILL} class="text-primary" />
              已收藏
            </span>
          )}
          {score > 0 && <span title={`个人评分 ${score} 星`}><FileRating score={score} size="xs" /></span>}
          {data.fl?.map(tag => (
            <FileTag
              key={tag.id}
              as="button"
              data-file-tag=""
              color={tag.color}
              aria-label={props.selectMode ? selection.value : `筛选标签：${tag.name}`}
              onClick={event => activate(event, () => void router.push({ name: 'drive', query: { tags: tag.id } }))}
            >
              {tag.name}
            </FileTag>
          ))}
        </div>
      )
    }

    return () => {
      const { data, gallery } = props
      const src = cover.value
      const rating = filmRating(gallery.rating)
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
      const film = gallery.title
      const untranscoded = isUntranscodedVideo(data)
      return (
        <>
          {src && <img aria-hidden="true" class="gallery-scene" loading="lazy" draggable={false} src={src} alt="" />}
          {slots.cover(src
            ? (
                <>
                  <img class="gallery-blur" loading="lazy" draggable={false} src={src} alt="" />
                  <img key={src} class="gallery-art" loading="lazy" draggable={false} src={src} alt="" onError={() => { failedCover.value = [...failedCover.value, src] }} />
                  {film && src === gallery.poster && <span class="gallery-lettering">{film}</span>}
                </>
              )
            : <FileKindIcon data={data} />)}
          <div class="gallery-info">
            {slots.name({
              content: (
                <>
                  <span class="gallery-head">
                    {film ? <span class="truncate" title={gallery.plot || film}>{film}</span> : displayedName}
                    {film && !!gallery.year && <small>{gallery.year}</small>}
                    {gallery.source && <small class="gallery-source">{gallery.source}</small>}
                  </span>
                  {film && displayedName}
                </>
              ),
            })}
            {badges()}
            <div class="gallery-facts ui-text-muted">
              {gallery.genres?.length ? <span class="max-w-[45%] truncate">{gallery.genres.join(' / ')}</span> : null}
              {rating && <span class="gallery-rating" title="影片评分（只读）">{rating}</span>}
              {(duration || gallery.dimensions || size) && (
                <span class="gallery-media">{[duration, gallery.dimensions, size].filter(Boolean).join(' · ')}</span>
              )}
              {!!data.t && <span class="gallery-date" title={format.dateTime(data.t)}>{`创建于 ${format.recentDateTime(data.t)}`}</span>}
              {data.current_time > 0 && duration && (
                <span class="sr-only">
                  已观看
                  {format.durationFromSeconds(data.current_time)}
                </span>
              )}
              {untranscoded && <span>未转码</span>}
              {slots.status()}
            </div>
          </div>
          {frames()}
        </>
      )
    }
  },
})
