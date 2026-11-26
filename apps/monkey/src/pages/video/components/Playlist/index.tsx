import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { Button, Pill, scrollbar, Skeleton, useReducedMotion } from '@115master/ui'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, nextTick, shallowRef, watch } from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { I, Icon } from '@/icons'
import PlaylistItem from './item'
import './index.css'

const FADE_SCROLL_DISTANCE = 16

const PLAYLIST_SKELETON_ROWS = [
  ['w-full', 'w-3/4'],
  ['w-5/6', 'w-2/3'],
  ['w-11/12', 'w-3/5'],
  ['w-4/5', 'w-1/2'],
  ['w-full', 'w-2/3'],
  ['w-5/6', 'w-3/4'],
] as const

const Playlist = defineComponent({
  name: 'Playlist',

  props: {
    playlist: {
      type: Object as PropType<ReturnType<typeof useDataPlaylist>>,
      required: true,
    },
    pickCode: {
      type: String,
      default: undefined,
    },
  },

  emits: {
    play: (_item: Share.Entity.FilesItem) => true,
    close: () => true,
  },

  setup(props, { emit }) {
    const content = shallowRef<HTMLElement>()
    const reducedMotion = useReducedMotion()
    let smoothTarget: string | undefined
    const margin = shallowRef(0)
    const fadeOpacity = shallowRef(0)
    const items = computed(() => props.playlist.state?.data ?? [])
    const currentIndex = computed(() => (
      props.pickCode
        ? items.value.findIndex(item => item.pc === props.pickCode)
        : -1
    ))
    const list = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
      count: items.value.length,
      getScrollElement: () => content.value ?? null,
      getItemKey: index => items.value[index]!.pc,
      estimateSize: () => 120,
      gap: 20,
      overscan: 3,
      scrollMargin: margin.value,
    })))
    const visible = computed(() => !!list.value.scrollRect?.height)

    function updateMargin() {
      margin.value = content.value ? Number.parseFloat(getComputedStyle(content.value).paddingTop) || 0 : 0
    }

    function updateScrollFade() {
      const scrollTop = content.value?.scrollTop ?? 0
      fadeOpacity.value = Math.min(1, Math.max(0, scrollTop / FADE_SCROLL_DISTANCE))
    }

    function syncScrollMetrics() {
      updateMargin()
      updateScrollFade()
    }

    watch(content, syncScrollMetrics, { flush: 'post' })
    useResizeObserver(content, syncScrollMetrics)
    useEventListener(content, ['scrollend', 'wheel', 'touchstart', 'pointerdown', 'keydown'], () => smoothTarget = undefined)
    watch(reducedMotion, (reduced) => {
      if (!reduced || smoothTarget === undefined)
        return
      const index = items.value.findIndex(item => item.pc === smoothTarget)
      smoothTarget = undefined
      if (index >= 0)
        list.value.scrollToIndex(index, { behavior: 'auto', align: 'center' })
    }, { flush: 'sync' })

    function play(item: Share.Entity.FilesItem) {
      if (item.pc === props.pickCode)
        return

      emit('play', item)
    }

    /** 按数据索引定位，目标项可能尚未挂载。 */
    async function scroll(withAnimation = true) {
      await nextTick()
      const index = currentIndex.value
      if (index < 0 || !content.value)
        return
      const smooth = withAnimation && !reducedMotion.value
      smoothTarget = smooth ? props.pickCode : undefined
      list.value.scrollToIndex(index, {
        behavior: smooth ? 'smooth' : 'auto',
        align: 'center',
      })
    }

    /** 抽屉隐藏时视口高度为 0；等实际尺寸就绪再居中，普通条目更新不改变滚动位置。 */
    watch(
      () => props.playlist.isReady && !props.playlist.isLoading
        && visible.value
        && currentIndex.value >= 0
        ? props.pickCode
        : undefined,
      (current, previous) => {
        if (current)
          void scroll(!!previous)
      },
      { immediate: true },
    )

    function body() {
      if (props.playlist.error) {
        return (
          <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-y-none px-4 pb-4">
            <ErrorStatusFeedback
              error={props.playlist.error}
              title="播放列表错误"
              detailLabel="查看播放列表错误"
            />
          </div>
        )
      }

      if (props.playlist.isLoading || !props.playlist.isReady) {
        return (
          <div
            role="status"
            class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-y-none px-4 pb-4"
          >
            <span class="sr-only">正在加载播放列表…</span>
            {PLAYLIST_SKELETON_ROWS.map((titleWidths, index) => (
              <div key={index} aria-hidden="true" class="flex shrink-0">
                <Skeleton class="aspect-video w-40 shrink-0 rounded-xl sm:w-50 sm:rounded-lg" />
                <div class="flex min-w-0 flex-1 flex-col justify-between gap-2 px-4 py-0.5">
                  <div class="flex flex-col gap-1.5">
                    <Skeleton shape="line" class={['h-3.5', titleWidths[0]]} />
                    <Skeleton shape="line" class={['h-3.5', titleWidths[1]]} />
                  </div>
                  <Skeleton shape="line" class="h-3 w-16" />
                </div>
              </div>
            ))}
          </div>
        )
      }

      return (
        <div class="relative flex min-h-0 flex-1 flex-col">
          <div
            aria-hidden="true"
            data-app-playlist-fade=""
            class="app-playlist__fade ui-z-raised pointer-events-none absolute inset-x-0 top-0"
            style={{ opacity: fadeOpacity.value }}
          />
          <div
            ref={content}
            role="region"
            aria-label="播放列表内容"
            tabindex={0}
            class={[
              scrollbar(),
              'flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-y-none px-4 pb-4',
            ]}
            onScroll={updateScrollFade}
          >
            <div class="relative shrink-0" style={{ height: `${list.value.getTotalSize()}px` }}>
              {list.value.getVirtualItems().map(row => (
                <div
                  key={String(row.key)}
                  ref={element => list.value.measureElement(element as HTMLElement | null)}
                  data-index={row.index}
                  class="absolute top-0 left-0 w-full"
                  style={{ transform: `translateY(${row.start - margin.value}px)` }}
                >
                  <PlaylistItem
                    item={items.value[row.index]!}
                    active={items.value[row.index]!.pc === props.pickCode}
                    onPlay={play}
                  />
                </div>
              ))}
            </div>
            <div class="divider text-base-content/30 mx-auto w-1/3" />
          </div>
        </div>
      )
    }

    return () => {
      const count = items.value.length

      return (
        <div class="app-playlist text-base-content relative box-border flex h-full min-h-0 flex-col">
          <header
            data-app-playlist-header=""
            class="flex h-[calc(var(--spacing)*12+var(--app-playlist-handle-space,0rem))] shrink-0 items-center justify-between gap-3 px-4 pt-[var(--app-playlist-handle-space,0rem)] sm:h-14 sm:pt-0"
          >
            <div class="flex min-w-0 items-center gap-2">
              <h2 class="truncate text-base leading-6 font-semibold tracking-tight">播放列表</h2>
              {count > 0 && (
                <Pill
                  variant="soft"
                  size="xs"
                  class="ui-text-muted shrink-0 text-xs font-medium tabular-nums"
                  aria-label={currentIndex.value >= 0 ? `第 ${currentIndex.value + 1} 项，共 ${count} 项` : `共 ${count} 项`}
                >
                  {currentIndex.value >= 0 ? `${currentIndex.value + 1} / ${count}` : count}
                </Pill>
              )}
            </div>
            <Button
              variant="ghost"
              shape="circle"
              size="sm"
              class="ui-text-muted hover:text-base-content -me-1.5 shrink-0"
              aria-label="关闭播放列表"
              title="关闭播放列表"
              onClick={() => emit('close')}
            >
              <Icon name={I.CLOSE} size="md" aria-hidden="true" />
            </Button>
          </header>

          {body()}
        </div>
      )
    }
  },
})

export default Playlist
