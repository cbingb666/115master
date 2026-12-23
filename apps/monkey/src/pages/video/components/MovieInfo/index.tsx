import type { Actor, NamedItem } from '@115master/movie-source'
import type { PropType, VNodeChild } from 'vue'
import type { CommentPlayback } from './components/MovieComments'
import type { DriveNfoDetailsData, NfoArtwork } from '@/adapters/movieSource'
import type { useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import { getMovieAvNumber } from '@115master/movie-source'
import { selectPrimaryMovieSource } from '@115master/movie-source/service'
import { Empty, Image, useModalAdapter } from '@115master/ui'
import { format } from '@115master/utils'
import {
  computed,
  defineComponent,
  Fragment,
  ref,
  watch,
} from 'vue'
import { getDriveNfoDetails } from '@/adapters/movieSource'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { useImageGallery } from '@/components/ImagePreviewer/useImageGallery'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useLockFn } from '@/hooks/useLockFn'
import { createGMImageLoader } from '@/utils/imageLoader'
import CopyButton from './components/CopyButton'
import MovieComments from './components/MovieComments'

function renderField(label: string, value: VNodeChild, className?: string) {
  return (
    <div class={['flex gap-2 text-sm', className]}>
      <span class="text-base-content/50 min-w-[4em] shrink-0">{label}</span>
      <span class="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">{value || '-'}</span>
    </div>
  )
}

function renderNamedItems(label: string, items?: NamedItem[], badge = false) {
  const classes = badge ? 'badge badge-neutral rounded-full' : undefined
  const values = items?.map((item) => {
    if (!item.url)
      return <span key={item.name} title={item.description} class={classes}>{item.name}</span>
    return (
      <a
        key={item.url}
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={item.description ?? item.url}
        class={classes ?? 'link'}
      >
        {item.name}
      </a>
    )
  })
  return renderField(label, values?.length ? values : undefined, badge ? 'min-h-6' : undefined)
}

export default defineComponent({
  name: 'MovieInfo',
  props: {
    nfo: Object as PropType<DriveNfoDetailsData>,
    nfoLoading: Boolean,
    visible: Boolean,
    commentPlayback: Object as PropType<CommentPlayback>,
    movieInfo: { type: Object as PropType<Pick<ReturnType<typeof useDataMovieInfo>, 'sources'>>, required: true },
  },
  setup(props) {
    const gallery = useImageGallery({ modal: useModalAdapter(), zoomFromThumbnail: true })
    const viewer = useImagePreviewer()
    const selectedLabel = ref<string>()
    const labels = computed(() => {
      const online = props.movieInfo.sources.map(source => source.label)
      return props.nfo ? ['NFO', ...online] : online
    })
    const availableSelection = computed(() => selectedLabel.value && labels.value.includes(selectedLabel.value)
      ? selectedLabel.value
      : undefined)
    const activeLabel = computed(() => selectPrimaryMovieSource({
      hasNfo: Boolean(props.nfo),
      selected: availableSelection.value,
      sources: props.movieInfo.sources.map(source => ({
        id: source.label,
        lazy: source.lazy,
        failed: Boolean(source.info.error.value),
        empty: source.info.state.value === null,
      })),
    }))
    const { cloudDownload } = useCloudDownloadAction()
    const openOfflineDownload = useLockFn((url: string) => cloudDownload(undefined, undefined, url))

    const DEFAULT_AVATAR
      = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2NjYyI+PHBhdGggZD0iTTEyIDJDNi40OCAyIDIgNi40OCAyIDEyczQuNDggMTAgMTAgMTAgMTAtNC40OCAxMC0xMFMxNy41MiAyIDEyIDJ6bTAgM2MxLjY2IDAgMyAxLjM0IDMgM3MtMS4zNCAzLTMgMy0zLTEuMzQtMy0zIDEuMzQtMyAzLTN6bTAgMTQuMmMtMi41IDAtNC43MS0xLjI4LTYtMy4yMi4wMy0xLjk5IDQtMy4wOCA2LTMuMDggMS45OSAwIDUuOTcgMS4wOSA2IDMuMDgtMS4yOSAxLjk0LTMuNSAzLjIyLTYgMy4yMnoiLz48L3N2Zz4='

    const activeSource = computed(() => props.movieInfo.sources.find(source => source.label === activeLabel.value))
    const activeNfo = computed(() => {
      if (activeLabel.value === 'NFO')
        return props.nfo
      const result = activeSource.value?.info.state.value
      return result && getDriveNfoDetails(result.movie, [])
    })
    const pendingLocal = computed(() => props.nfoLoading && !props.nfo && !availableSelection.value
      && (!activeSource.value || activeSource.value.lazy))
    watch([activeSource, () => props.visible, pendingLocal], ([source, visible, waiting]) => {
      if (visible && source?.lazy && !waiting)
        void source.info.load()
    }, { immediate: true })
    watch(activeLabel, viewer.close)

    const avatarLoader = computed(() => {
      if (!activeSource.value)
        return undefined
      const { info, confirmMissingAvatar, imageReferer } = activeSource.value
      const baseUrl = info.state.value?.provider.baseUrl
      const referer = imageReferer ?? (baseUrl ? new URL('/', baseUrl).href : undefined)
      if (!referer)
        return undefined
      return createGMImageLoader({
        referer,
        transform: false,
        missingSrc: DEFAULT_AVATAR,
        confirmMissing: confirmMissingAvatar,
      })
    })

    const tmdbImages = createGMImageLoader({ referer: '', transform: false })
    const refererImageLoaders = new Map<string, ReturnType<typeof createGMImageLoader>>()
    function getRefererLoader(referer: string) {
      let loader = refererImageLoaders.get(referer)
      if (!loader) {
        loader = createGMImageLoader({ referer, transform: false })
        refererImageLoaders.set(referer, loader)
      }
      return loader
    }
    const previewLoader = computed(() => {
      const referer = activeSource.value?.imageReferer
      if (referer)
        return getRefererLoader(referer)
      return activeLabel.value === 'TMDB' ? tmdbImages : undefined
    })
    const MEDIA_POSTER_SOURCES = new Set(['TMDB', 'Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'AniList'])
    const previews = computed(() => {
      const art = activeNfo.value?.movie.art
      const includePoster = Boolean(art?.poster && activeLabel.value && MEDIA_POSTER_SOURCES.has(activeLabel.value))
      const images = includePoster ? [art!.poster!, ...art!.fanart ?? []] : art?.fanart
      return images?.map(({ url }, index) => ({
        src: url,
        alt: url === art?.poster?.url ? '海报' : `影片剧照 ${index + 1}`,
      })) ?? []
    })
    watch(previews, gallery.destroy, { flush: 'sync' })

    function openArtwork(image: NfoArtwork) {
      if (activeNfo.value)
        viewer.open(activeNfo.value.artwork.map(art => art.file), image.file)
    }

    function renderActor(actor: Actor) {
      const portrait = activeNfo.value?.artwork.find(image => image.role === 'actor' && image.actor === actor.name)
      const content = (
        <>
          <div class="avatar relative shrink-0">
            <div class="w-18 rounded-full">
              <Image
                src={portrait?.file.u || actor.thumb || DEFAULT_AVATAR}
                loader={actor.thumb ? avatarLoader.value : undefined}
                alt={actor.name}
                class="aspect-square w-full rounded-full"
                fit="cover"
              />
            </div>
            {actor.sex !== undefined && (
              <span
                class={[
                  'text-secondary-content absolute -top-0.5 -right-0.5 flex h-4 w-4 rotate-45 items-center justify-center rounded-full text-xs',
                  actor.sex === 1 ? 'bg-secondary/80' : 'bg-primary/80',
                ]}
              >
                {actor.sex === 1 ? '♀' : '♂'}
              </span>
            )}
          </div>
          <span class="text-base-content pr-2 text-base [overflow-wrap:anywhere]">
            {actor.name}
            {actor.role && <span class="text-base-content/60 text-sm">{`（${actor.role}）`}</span>}
          </span>
        </>
      )
      const classes = 'flex max-w-full items-center gap-3 no-underline'
      if (actor.url)
        return <a key={actor.name} class={classes} href={actor.url} target="_blank">{content}</a>
      if (portrait)
        return <button key={actor.name} type="button" class={[classes, 'cursor-zoom-in']} onClick={() => openArtwork(portrait)}>{content}</button>
      return <div key={actor.name} class={classes}>{content}</div>
    }

    function renderMovieInfo() {
      const nfo = activeNfo.value
      const source = activeSource.value
      const info = source?.info
      if (info?.error.value) {
        return (
          <ErrorStatusFeedback
            class="mx-auto my-20"
            layout="page"
            error={info.error.value}
            title="影片信息错误"
            detailLabel="查看影片信息错误"
            onRetry={info.load}
          />
        )
      }

      if (info?.isLoading.value || pendingLocal.value) {
        return (
          <Fragment key="loading">
            <div class="mb-6">
              <div class="text-base-content app-file-name-wrap text-xl font-bold">
                <div class="skeleton h-14 w-4/5" />
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <div class="relative w-fit">
                <div class="flex w-full items-center gap-3 no-underline">
                  <div class="skeleton h-15 w-15 shrink-0 rounded-full" />
                  <div class="skeleton h-4 w-20" />
                </div>
              </div>
            </div>
            <div class="flex flex-col gap-3">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} class="flex gap-2 text-sm">
                  <div class="skeleton h-4 w-xs" />
                </div>
              ))}
            </div>
          </Fragment>
        )
      }

      const online = info?.state.value
      if (!nfo)
        return <Empty layout="page" title="未找到影片信息" />

      const { title, summary, movie: details } = nfo
      const code = details.code || getMovieAvNumber(details)
      const detailUrl = online?.provider.detailUrl
      const detailLink = detailUrl && (
        <a href={detailUrl} target="_blank" rel="noopener noreferrer" class="link">
          {code || title || source?.label}
        </a>
      )
      const heading = code ? title : detailLink || title
      const loadComments = online && source?.getCommentLoader?.(online)
      const artwork = nfo.artwork.filter(image => image.role !== 'actor')
      const previewClass = 'aspect-square overflow-hidden hover:opacity-80'

      return (
        <Fragment key={activeLabel.value}>
          {(heading || summary) && (
            <header class="space-y-3">
              {heading && <h3 class="text-base-content app-file-name-wrap text-xl font-bold">{heading}</h3>}
              {summary && <p class="text-base-content/85 text-sm leading-6 wrap-anywhere whitespace-pre-wrap">{summary}</p>}
            </header>
          )}
          {!!details.actors?.length && (
            <div class="flex flex-wrap gap-2">
              {details.actors.map(renderActor)}
            </div>
          )}
          <div class="flex flex-col gap-3">
            {code && renderField(details.code ? '片商编号' : '番号', [detailLink || code, <CopyButton text={code} />], 'min-h-6')}
            {renderField(details.productionDate ? '发行日期' : '日期', details.premiered ?? details.year)}
            {details.productionDate && renderField('制作日期', details.productionDate)}
            {renderField('时长', format.duration(details.runtime))}
            {renderNamedItems('导演', details.directors)}
            {renderNamedItems('片商', details.studios)}
            {!!details.links?.length && renderNamedItems('原始链接', details.links)}
            {renderNamedItems('系列', details.sets, true)}
            {renderNamedItems('类别', details.genres, true)}
            {nfo.episode && renderField('集数', nfo.episode)}
            {nfo.ratings && renderField('评分', nfo.ratings)}
            {nfo.kind && renderField('类型', nfo.kind)}
            {nfo.originalTitle && renderField('原名', nfo.originalTitle)}
            {details.tagline && renderField('标语', details.tagline)}
            {!!details.writers?.length && renderNamedItems('编剧', details.writers)}
            {!!details.countries?.length && renderField('地区', details.countries.join('、'))}
            {!!details.tags?.length && renderNamedItems('标签', details.tags, true)}
            {details.mpaa && renderField('分级', details.mpaa)}
            {details.userRating !== undefined && renderField('自评', String(details.userRating))}
            {nfo.streams.map(([label, value]) => renderField(label, value))}
          </div>
          <div class="grid grid-cols-3 gap-3 empty:hidden md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9">
            {artwork.map((image) => {
              const label = image.role === 'poster' ? '海报' : image.role === 'thumb' ? '缩略图' : '剧照'
              return (
                <button
                  key={image.file.fid}
                  class={[previewClass, 'cursor-zoom-in']}
                  type="button"
                  aria-label={`查看${label}：${image.file.n}`}
                  onClick={() => openArtwork(image)}
                >
                  <Image src={image.file.u} alt={label} class="size-full" fit="cover" lazy />
                </button>
              )
            })}
            {previews.value.map((image, index) => (
              <a
                key={index}
                class={previewClass}
                href={image.src}
                target="_blank"
                onClick={(event) => {
                  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                    return
                  event.preventDefault()
                  if (previewLoader.value)
                    gallery.open(previews.value, index, event.currentTarget, previewLoader.value)
                  else
                    gallery.open(previews.value, index, event.currentTarget)
                }}
              >
                <Image src={image.src} loader={previewLoader.value} alt={image.alt} class="size-full" fit="cover" lazy />
              </a>
            ))}
          </div>
          {loadComments && online && source?.getSearchUrl && (
            <MovieComments
              key={`${activeLabel.value}:${online.provider.detailUrl}`}
              loadComments={loadComments}
              playback={props.commentPlayback}
              getMovieSearchUrl={source.getSearchUrl}
              onOfflineDownload={openOfflineDownload}
            />
          )}
        </Fragment>
      )
    }

    function handleSourceTabKeydown(event: KeyboardEvent, index: number) {
      const count = labels.value.length
      if (count <= 1)
        return

      let nextIndex: number | undefined
      switch (event.key) {
        case 'ArrowDown':
          nextIndex = (index + 1) % count
          break
        case 'ArrowUp':
          nextIndex = (index - 1 + count) % count
          break
        case 'Home':
          nextIndex = 0
          break
        case 'End':
          nextIndex = count - 1
          break
        default:
          return
      }

      event.preventDefault()
      selectedLabel.value = labels.value[nextIndex]
      if (event.currentTarget instanceof HTMLElement)
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]').item(nextIndex)?.focus()
    }

    return () => (
      <div class="mx-auto grid w-full max-w-7xl grid-cols-[auto_minmax(0,1fr)] items-start gap-x-6 px-4 sm:px-6 2xl:max-w-none 2xl:grid-cols-[minmax(max-content,1fr)_minmax(0,80rem)_minmax(0,1fr)] 2xl:gap-x-8 2xl:px-0">
        <nav
          aria-label="影片信息来源"
          class="sticky top-[33.3333vh] self-start 2xl:justify-self-end"
        >
          <div
            role="tablist"
            aria-orientation="vertical"
            class="border-base-content/12 flex flex-col items-stretch gap-1 border-r py-0.5 pr-3"
          >
            {labels.value.map((label, index) => {
              const active = label === activeLabel.value
              return (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={active ? 'true' : 'false'}
                  tabindex={active ? 0 : -1}
                  data-app-movie-info-source={label}
                  class={[
                    'rounded-selector relative min-w-17 cursor-pointer px-3 py-1.5 text-left text-sm whitespace-nowrap transition-colors duration-150 ease-[var(--ui-ease-standard)] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none',
                    active
                      ? 'bg-base-content/10 text-base-content after:bg-base-content font-medium after:absolute after:top-1.5 after:right-[-13px] after:bottom-1.5 after:w-0.5 after:rounded-full'
                      : 'text-base-content/55 hover:text-base-content/90 hover:bg-(--ui-state-hover)',
                  ]}
                  onClick={() => selectedLabel.value = label}
                  onKeydown={event => handleSourceTabKeydown(event, index)}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </nav>
        <div class="flex min-w-0 flex-col gap-8">
          {renderMovieInfo()}
        </div>
      </div>
    )
  },
})
