import type { PropType } from 'vue'
import type { useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import { Empty, Image, useModalAdapter } from '@115master/ui'
import { format } from '@115master/utils'
import {
  computed,
  defineComponent,
  Fragment,
  ref,
  watch,
} from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { useImageGallery } from '@/components/ImagePreviewer/useImageGallery'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useLockFn } from '@/hooks/useLockFn'
import { createGMImageLoader } from '@/utils/imageLoader'
import CopyButton from './components/CopyButton'
import MovieComments from './components/MovieComments'

export default defineComponent({
  name: 'MovieInfo',
  props: {
    movieInfo: { type: Object as PropType<ReturnType<typeof useDataMovieInfo>>, required: true },
  },
  setup(props) {
    const gallery = useImageGallery({ modal: useModalAdapter(), zoomFromThumbnail: true })
    const activeSourceIndex = ref(0)
    const { cloudDownload } = useCloudDownloadAction()
    const openOfflineDownload = useLockFn((url: string) => cloudDownload(undefined, undefined, url))

    /** 默认头像（灰色的人形轮廓） */
    const DEFAULT_AVATAR
      = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2NjYyI+PHBhdGggZD0iTTEyIDJDNi40OCAyIDIgNi40OCAyIDEyczQuNDggMTAgMTAgMTAgMTAtNC40OCAxMC0xMFMxNy41MiAyIDEyIDJ6bTAgM2MxLjY2IDAgMyAxLjM0IDMgM3MtMS4zNCAzLTMgMy0zLTEuMzQtMy0zIDEuMzQtMyAzLTN6bTAgMTQuMmMtMi41IDAtNC43MS0xLjI4LTYtMy4yMi4wMy0xLjk5IDQtMy4wOCA2LTMuMDggMS45OSAwIDUuOTcgMS4wOSA2IDMuMDgtMS4yOSAxLjk0LTMuNSAzLjIyLTYgMy4yMnoiLz48L3N2Zz4='

    const activeSource = computed(() => props.movieInfo.sources[activeSourceIndex.value] ?? props.movieInfo.sources[0])

    const avatarLoader = computed(() => {
      const { info, confirmMissingAvatar } = activeSource.value
      const baseUrl = info.state.value?.baseUrl
      if (!baseUrl)
        return undefined
      return createGMImageLoader({
        referer: new URL('/', baseUrl).href,
        transform: false,
        missingSrc: DEFAULT_AVATAR,
        confirmMissing: confirmMissingAvatar,
      })
    })

    const previews = computed(() => {
      const { error, isLoading, state } = activeSource.value.info
      if (error.value || isLoading.value)
        return []
      return state.value?.preview?.flatMap(({ raw }, index) => raw
        ? [{ src: raw, alt: `影片剧照 ${index + 1}` }]
        : []) ?? []
    })
    watch(previews, gallery.destroy, { flush: 'sync' })

    function renderMovieInfo() {
      const { error, isLoading, state } = activeSource.value.info
      if (error.value) {
        return (
          <ErrorStatusFeedback
            class="mx-auto my-20"
            layout="page"
            error={error.value}
            title="影片信息错误"
            detailLabel="查看影片信息错误"
          />
        )
      }

      if (isLoading.value) {
        return (
          <Fragment key="loading">
            <div class="mb-6">
              <div class="text-base-content text-xl font-bold break-words break-all">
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

      const details = state.value
      if (!details)
        return <Empty layout="page" title="未找到影片信息" />

      const loadComments = activeSource.value.getCommentLoader?.(details.detailUrl)

      return (
        <Fragment key="details">
          {/* header */}
          <div
            key={activeSourceIndex.value}
            class="mb-6"
          >
            {/* 标题 */}
            <div class="text-base-content text-xl font-bold break-words break-all">
              <span>{details.title}</span>
            </div>
          </div>
          {/* 演员列表 */}
          <div class="flex flex-wrap gap-2">
            {details.actors?.map(actor => (
              <div
                key={actor.name}
                class="relative w-fit"
              >
                {actor.url
                  ? (
                      <a
                        class="flex w-full items-center gap-3 no-underline"
                        href={actor.url}
                        target="_blank"
                      >
                        <div class="avatar relative">
                          <div class="w-18 rounded-full">
                            <Image src={actor.face || DEFAULT_AVATAR} loader={actor.face ? avatarLoader.value : undefined} alt={actor.name} class="aspect-square w-full rounded-full" fit="cover" />
                          </div>
                          {actor.sex !== undefined
                            ? (
                                <span
                                  class={[
                                    'text-secondary-content absolute -top-0.5 -right-0.5 flex h-4 w-4 rotate-45 items-center justify-center rounded-full text-xs',
                                    actor.sex === 1 ? 'bg-secondary/80' : 'bg-primary/80',
                                  ]}
                                >
                                  {actor.sex === 1 ? '♀' : '♂'}
                                </span>
                              )
                            : null}
                        </div>
                        <span class="text-base-content pr-2 text-base">{actor.name}</span>
                      </a>
                    )
                  : (
                      <div class="flex w-full items-center gap-3 no-underline">
                        <div class="avatar relative">
                          <div class="w-18 rounded-full">
                            <Image src={actor.face || DEFAULT_AVATAR} loader={actor.face ? avatarLoader.value : undefined} alt={actor.name} class="aspect-square w-full rounded-full" fit="cover" />
                          </div>
                          {actor.sex !== undefined
                            ? (
                                <span
                                  class={[
                                    'text-secondary-content absolute -top-0.5 -right-0.5 flex h-4 w-4 rotate-45 items-center justify-center rounded-full text-xs',
                                    actor.sex === 1 ? 'bg-secondary/80' : 'bg-primary/80',
                                  ]}
                                >
                                  {actor.sex === 1 ? '♀' : '♂'}
                                </span>
                              )
                            : null}
                        </div>
                        <span class="text-base-content pr-2 text-base">{actor.name}</span>
                      </div>
                    )}
              </div>
            ))}
          </div>
          {/* content */}
          <div class="flex flex-col gap-3">
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 番号 '}</span>
              <span class="flex flex-wrap items-center gap-2">
                <a
                  href={details.detailUrl}
                  target="_blank"
                  class="link"
                >
                  {details.avNumber ?? '-'}
                </a>
                {details.avNumber
                  ? (
                      <CopyButton text={details.avNumber} />
                    )
                  : null}
              </span>
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 日期 '}</span>
              <span class="flex flex-wrap items-center gap-2">{format.date(details.date) ?? '-'}</span>
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 时长 '}</span>
              <span class="flex flex-wrap items-center gap-2">{format.duration(details.duration) || '-'}</span>
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 导演 '}</span>
              {!details.director
                ? (
                    <span key={0} class="flex flex-wrap items-center gap-2">-</span>
                  )
                : (
                    <span
                      key={1}
                      class="flex flex-wrap items-center gap-2"
                    >
                      {details.director.map(director => (
                        <a key={director.name} href={director.url} target="_blank" class="link">{director.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 片商 '}</span>
              {!details.studio
                ? (
                    <span key={2} class="flex flex-wrap items-center gap-2">-</span>
                  )
                : (
                    <span
                      key={3}
                      class="flex flex-wrap items-center gap-2"
                    >
                      {details.studio.map(studio => (
                        <a key={studio.name} href={studio.url} target="_blank" class="link">{studio.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 系列 '}</span>
              {!details.series
                ? (
                    <span key={4} class="flex flex-wrap items-center gap-2">-</span>
                  )
                : (
                    <span
                      key={5}
                      class="flex flex-wrap items-center gap-2"
                    >
                      {details.series.map(serie => (
                        <a key={serie.name} href={serie.url} target="_blank" class="badge badge-neutral rounded-full">{serie.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class="flex gap-2 text-sm">
              <span class="text-base-content/50 min-w-10">{' 类别 '}</span>
              {!details.category
                ? (
                    <span key={6} class="flex flex-wrap items-center gap-2">-</span>
                  )
                : (
                    <span
                      key={7}
                      class="flex flex-wrap items-center gap-2"
                    >
                      {details.category.map(category => (
                        <a key={category.name} href={category.url} target="_blank" class="badge badge-neutral rounded-full">{category.name}</a>
                      ))}
                    </span>
                  )}
            </div>
          </div>
          {/* 缩略图 */}
          <div
            class="grid grid-cols-3 gap-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9"
          >
            {previews.value.map((image, index) => (
              <a
                key={index}
                class="aspect-square overflow-hidden hover:opacity-80"
                href={image.src}
                target="_blank"
                onClick={(event) => {
                  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                    return
                  event.preventDefault()
                  gallery.open(previews.value, index, event.currentTarget)
                }}
              >
                <Image src={image.src} alt={image.alt} class="size-full" fit="cover" lazy />
              </a>
            ))}
          </div>
          {loadComments && (
            <MovieComments
              key={`${activeSourceIndex.value}:${details.detailUrl}`}
              loadComments={loadComments}
              getMovieSearchUrl={activeSource.value.getSearchUrl}
              onOfflineDownload={openOfflineDownload}
            />
          )}
        </Fragment>
      )
    }

    function handleSourceTabKeydown(event: KeyboardEvent, index: number) {
      const count = props.movieInfo.sources.length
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
      activeSourceIndex.value = nextIndex
      if (event.currentTarget instanceof HTMLElement)
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]').item(nextIndex)?.focus()
    }

    return () => (
      <div class="mx-auto grid w-full max-w-7xl grid-cols-[auto_minmax(0,1fr)] items-start gap-x-6 px-4 sm:px-6 2xl:max-w-none 2xl:grid-cols-[minmax(max-content,1fr)_minmax(0,80rem)_minmax(0,1fr)] 2xl:gap-x-8 2xl:px-0">
        <nav
          aria-label="影片信息来源"
          class="sticky top-[var(--movie-info-sticky-top,1.5rem)] self-start 2xl:justify-self-end"
        >
          <div
            role="tablist"
            aria-orientation="vertical"
            class="border-base-content/12 flex flex-col items-stretch gap-1 border-r py-0.5 pr-3"
          >
            {props.movieInfo.sources.map((source, index) => {
              const active = index === activeSourceIndex.value
              return (
                <button
                  key={source.label}
                  type="button"
                  role="tab"
                  aria-selected={active ? 'true' : 'false'}
                  tabindex={active ? 0 : -1}
                  data-app-movie-info-source={source.label}
                  class={[
                    'rounded-selector relative cursor-pointer px-3 py-1.5 text-left text-sm whitespace-nowrap transition-colors duration-150 ease-[var(--ui-ease-standard)] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none',
                    active
                      ? 'bg-base-content/10 text-base-content after:bg-base-content font-medium after:absolute after:top-1.5 after:-right-[13px] after:bottom-1.5 after:w-0.5 after:rounded-full'
                      : 'text-base-content/55 hover:text-base-content/90 hover:bg-(--ui-state-hover)',
                  ]}
                  onClick={() => activeSourceIndex.value = index}
                  onKeydown={event => handleSourceTabKeydown(event, index)}
                >
                  {source.label}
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
