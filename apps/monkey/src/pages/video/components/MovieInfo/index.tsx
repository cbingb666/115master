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
import { clsx } from '@/utils/clsx'
import { usePhotoSwipeMotion } from '@/utils/photoSwipeMotion'
import CopyButton from './components/CopyButton'
import 'photoswipe/style.css'

export default defineComponent({
  name: 'MovieInfo',
  props: {
    movieInfos: { type: Object as PropType<ReturnType<typeof useDataMovieInfo>>, required: true },
  },
  setup(props) {
    const styles = clsx({
      // 容器样式
      container: {
        main: 'relative flex flex-col',
        content: 'flex flex-col gap-8',
      },
      // Tab 样式
      tabs: {
        container: 'tabs tabs-border absolute top-0 right-0',
        item: 'tab',
        active: 'tab-active',
      },
      // Skeleton
      skeleton: {
        title: 'skeleton h-14 w-4/5',
        avatar: 'skeleton h-15 w-15 shrink-0 rounded-full',
        name: 'skeleton h-4 w-20',
        contentLine: 'skeleton h-4 w-xs',
      },
      // 状态样式
      states: {
        error: 'mx-auto my-20',
        empty: 'mx-auto my-20',
      },
      // 头部样式
      header: {
        container: 'mb-6',
        title: 'text-base-content pr-36 text-xl font-bold break-words break-all',
        titleText: '',
      },
      // 演员
      actors: {
        container: 'flex flex-wrap gap-2',
        item: 'relative w-fit',
        content: 'flex w-full items-center gap-3 no-underline',
        avatarWrapper: 'avatar relative',
        avatarContainer: 'w-18 rounded-full',
        avatarImage: 'rounded-full',
        name: 'text-base-content pr-2 text-base',
        sexBadge: {
          base: 'text-secondary-content absolute -top-0.5 -right-0.5 flex h-4 w-4 rotate-45 items-center justify-center rounded-full text-xs',
          female: 'bg-secondary/80',
          male: 'bg-primary/80',
        },
      },
      // 内容样式
      content: {
        container: 'flex flex-col gap-3',
        item: 'flex gap-2 text-sm',
        label: 'text-base-content/50 min-w-10',
        value: 'flex flex-wrap items-center gap-2',
        link: 'link',
        badge: 'badge badge-neutral rounded-full',
      },
      // 缩略图样式
      thumbnails: {
        container:
          'grid grid-cols-3 gap-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9',
        item: 'aspect-square overflow-hidden hover:opacity-80',
        image: 'size-full object-cover',
      },
    })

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
            class={styles.states.error}
            error={error.value}
            title="影片信息错误"
            detailLabel="查看影片信息错误"
          />
        )
      }

      if (isLoading.value) {
        return (
          <Fragment key="loading">
            <div class={styles.header.container}>
              <div class={styles.header.title}>
                <div class={styles.skeleton.title} />
              </div>
            </div>
            <div class={styles.actors.container}>
              <div class={styles.actors.item}>
                <div class={styles.actors.content}>
                  <div class={styles.skeleton.avatar} />
                  <div class={styles.skeleton.name} />
                </div>
              </div>
            </div>
            <div class={styles.content.container}>
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} class={styles.content.item}>
                  <div class={styles.skeleton.contentLine} />
                </div>
              ))}
            </div>
          </Fragment>
        )
      }

      const details = state.value
      if (!details)
        return <Empty class={styles.states.empty} description="暂无影片信息，可能番号无法识别" size="2xl" />

      return (
        <Fragment key="details">
          {/* header */}
          <div
            key={activeSource.value}
            class={styles.header.container}
          >
            {/* 标题 */}
            <div class={styles.header.title}>
              <span class={styles.header.titleText}>{details.title}</span>
            </div>
          </div>
          {/* 演员列表 */}
          <div class={styles.actors.container}>
            {details.actors?.map(actor => (
              <div
                key={actor.name}
                class={styles.actors.item}
              >
                {actor.url
                  ? (
                      <a
                        class={styles.actors.content}
                        href={actor.url}
                        target="_blank"
                      >
                        <div class={styles.actors.avatarWrapper}>
                          <div class={styles.actors.avatarContainer}>
                            <Image src={actor.face || DEFAULT_AVATAR} alt={actor.name} class="aspect-square w-full rounded-full" fit="cover" />
                          </div>
                          {actor.sex !== undefined
                            ? (
                                <span
                                  class={[
                                    styles.actors.sexBadge.base,
                                    actor.sex === 1 ? styles.actors.sexBadge.female : styles.actors.sexBadge.male,
                                  ]}
                                >
                                  {actor.sex === 1 ? '♀' : '♂'}
                                </span>
                              )
                            : null}
                        </div>
                        <span class={styles.actors.name}>{actor.name}</span>
                      </a>
                    )
                  : (
                      <div class={styles.actors.content}>
                        <div class={styles.actors.avatarWrapper}>
                          <div class={styles.actors.avatarContainer}>
                            <Image src={actor.face || DEFAULT_AVATAR} alt={actor.name} class="aspect-square w-full rounded-full" fit="cover" />
                          </div>
                          {actor.sex !== undefined
                            ? (
                                <span
                                  class={[
                                    styles.actors.sexBadge.base,
                                    actor.sex === 1 ? styles.actors.sexBadge.female : styles.actors.sexBadge.male,
                                  ]}
                                >
                                  {actor.sex === 1 ? '♀' : '♂'}
                                </span>
                              )
                            : null}
                        </div>
                        <span class={styles.actors.name}>{actor.name}</span>
                      </div>
                    )}
              </div>
            ))}
          </div>
          {/* content */}
          <div class={styles.content.container}>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 番号 '}</span>
              <span class={styles.content.value}>
                <a
                  href={details.detailUrl}
                  target="_blank"
                  class={styles.content.link}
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
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 日期 '}</span>
              <span class={styles.content.value}>{format.date(details.date) ?? '-'}</span>
            </div>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 时长 '}</span>
              <span class={styles.content.value}>{format.duration(details.duration) ?? '-'}</span>
            </div>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 导演 '}</span>
              {!details.director
                ? (
                    <span key={0} class={styles.content.value}>-</span>
                  )
                : (
                    <span
                      key={1}
                      class={styles.content.value}
                    >
                      {details.director.map(director => (
                        <a key={director.name} href={director.url} target="_blank" class={styles.content.link}>{director.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 片商 '}</span>
              {!details.studio
                ? (
                    <span key={2} class={styles.content.value}>-</span>
                  )
                : (
                    <span
                      key={3}
                      class={styles.content.value}
                    >
                      {details.studio.map(studio => (
                        <a key={studio.name} href={studio.url} target="_blank" class={styles.content.link}>{studio.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 系列 '}</span>
              {!details.series
                ? (
                    <span key={4} class={styles.content.value}>-</span>
                  )
                : (
                    <span
                      key={5}
                      class={styles.content.value}
                    >
                      {details.series.map(serie => (
                        <a key={serie.name} href={serie.url} target="_blank" class={styles.content.badge}>{serie.name}</a>
                      ))}
                    </span>
                  )}
            </div>
            <div class={styles.content.item}>
              <span class={styles.content.label}>{' 类别 '}</span>
              {!details.category
                ? (
                    <span key={6} class={styles.content.value}>-</span>
                  )
                : (
                    <span
                      key={7}
                      class={styles.content.value}
                    >
                      {details.category.map(category => (
                        <a key={category.name} href={category.url} target="_blank" class={styles.content.badge}>{category.name}</a>
                      ))}
                    </span>
                  )}
            </div>
          </div>
          {/* 缩略图 */}
          <div
            ref={movieInfoThumb}
            class={styles.thumbnails.container}
          >
            {details.preview?.map(item => (
              <a
                key={item.thumbnail}
                class={styles.thumbnails.item}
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
      <div class={styles.container.main}>
        <div class={styles.container.content}>
          {/* 源切换 Tab */}
          <div class={styles.tabs.container}>
            <a
              class={[
                styles.tabs.item,
                activeSource.value === 'javDBState' ? styles.tabs.active : '',
              ]}
              onClick={() => activeSource.value = 'javDBState'}
            >
              {' JavDB '}
            </a>
            <a
              class={[
                styles.tabs.item,
                activeSource.value === 'javBusState' ? styles.tabs.active : '',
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
