import type { PropType } from 'vue'
import type { useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import { Empty, Image } from '@115master/ui'
import { format } from '@115master/utils'
import PhotoSwipeLightbox from 'photoswipe/lightbox'
import {
  computed,
  defineComponent,
  Fragment,
  nextTick,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { createGMImageLoader } from '@/utils/imageLoader'
import { confirmJavDBAvatarMissing } from '@/utils/jav/javDB'
import { usePhotoSwipeMotion } from '@/utils/photoSwipeMotion'
import CopyButton from './components/CopyButton'
import 'photoswipe/style.css'

export default defineComponent({
  name: 'MovieInfo',
  props: {
    movieInfos: { type: Object as PropType<ReturnType<typeof useDataMovieInfo>>, required: true },
  },
  setup(props) {
    const movieInfoThumb = ref<HTMLElement | null>(null)
    const lightbox = shallowRef<PhotoSwipeLightbox | null>(null)
    usePhotoSwipeMotion(lightbox)
    const activeSource = ref<'javDBState' | 'javBusState'>('javDBState')

    /** 默认头像（灰色的人形轮廓） */
    const DEFAULT_AVATAR
      = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iI2NjYyI+PHBhdGggZD0iTTEyIDJDNi40OCAyIDIgNi40OCAyIDEyczQuNDggMTAgMTAgMTAgMTAtNC40OCAxMC0xMFMxNy41MiAyIDEyIDJ6bTAgM2MxLjY2IDAgMyAxLjM0IDMgM3MtMS4zNCAzLTMgMy0zLTEuMzQtMy0zIDEuMzQtMyAzLTN6bTAgMTQuMmMtMi41IDAtNC43MS0xLjI4LTYtMy4yMi4wMy0xLjk5IDQtMy4wOCA2LTMuMDggMS45OSAwIDUuOTcgMS4wOSA2IDMuMDgtMS4yOSAxLjk0LTMuNSAzLjIyLTYgMy4yMnoiLz48L3N2Zz4='

    const movieInfo = computed(() => {
      return props.movieInfos[activeSource.value]
    })

    const avatarLoader = computed(() => {
      const baseUrl = movieInfo.value.state.value?.baseUrl
      if (!baseUrl)
        return undefined
      return createGMImageLoader({
        referer: new URL('/', baseUrl).href,
        transform: false,
        missingSrc: DEFAULT_AVATAR,
        confirmMissing: activeSource.value === 'javDBState' ? confirmJavDBAvatarMissing : undefined,
      })
    })

    watch(movieInfoThumb, async () => {
      if (!movieInfoThumb.value)
        return
      lightbox.value?.destroy()
      await nextTick()
      lightbox.value = new PhotoSwipeLightbox({
        gallery: movieInfoThumb.value,
        children: 'a',
        pswpModule: () => import('photoswipe'),
        mouseMovePan: true,
        initialZoomLevel: 'fit',
        wheelToZoom: true,
      })
      lightbox.value.init()
      lightbox.value.addFilter('domItemData', (itemData, element) => {
        itemData.width = element.querySelector('img')?.naturalWidth
        itemData.height = element.querySelector('img')?.naturalHeight
        return itemData
      })
    })

    function renderMovieInfo() {
      const { error, isLoading, state } = movieInfo.value
      if (error.value) {
        return (
          <ErrorStatusFeedback
            class="mx-auto my-20"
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
              <div class="text-base-content pr-36 text-xl font-bold break-words break-all">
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
        return <Empty class="mx-auto my-20" description="未找到影片信息" size="2xl" />

      return (
        <Fragment key="details">
          {/* header */}
          <div
            key={activeSource.value}
            class="mb-6"
          >
            {/* 标题 */}
            <div class="text-base-content pr-36 text-xl font-bold break-words break-all">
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
            ref={movieInfoThumb}
            class="grid grid-cols-3 gap-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9"
          >
            {details.preview?.map(item => (
              <a
                key={item.thumbnail}
                class="aspect-square overflow-hidden hover:opacity-80"
                href={item.raw}
                target="_blank"
              >
                <Image src={item.raw || ''} alt="thumb" class="size-full" fit="cover" lazy />
              </a>
            ))}
          </div>
        </Fragment>
      )
    }

    return () => (
      <div class="relative flex flex-col">
        <div class="flex flex-col gap-8">
          {/* 源切换 Tab */}
          <div class="tabs tabs-border absolute top-0 right-0">
            <a
              class={[
                'tab',
                activeSource.value === 'javDBState' ? 'tab-active' : '',
              ]}
              onClick={() => activeSource.value = 'javDBState'}
            >
              {' JavDB '}
            </a>
            <a
              class={[
                'tab',
                activeSource.value === 'javBusState' ? 'tab-active' : '',
              ]}
              onClick={() => activeSource.value = 'javBusState'}
            >
              {' JavBus '}
            </a>
          </div>
          {renderMovieInfo()}
        </div>
      </div>
    )
  },
})
