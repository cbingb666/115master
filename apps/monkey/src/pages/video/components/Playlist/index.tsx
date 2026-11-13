import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { Button, scrollbar, useReducedMotion } from '@115master/ui'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, nextTick, shallowRef, watch } from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { I, Icon } from '@/icons'
import PlaylistItem from './item'
import './index.css'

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
    const items = computed(() => props.playlist.state?.data ?? [])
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

    watch(content, updateMargin, { flush: 'post' })
    useResizeObserver(content, updateMargin)
    useEventListener(content, ['scrollend', 'wheel', 'touchstart', 'pointerdown', 'keydown'], () => smoothTarget = undefined)
    watch(reducedMotion, (reduced) => {
      if (!reduced || smoothTarget === undefined)
        return
      const index = items.value.findIndex(item => item.pc === smoothTarget)
      smoothTarget = undefined
      if (index >= 0)
        list.value.scrollToIndex(index, { behavior: 'auto', align: 'center' })
    }, { flush: 'sync' })

    /** 点击播放 */
    function play(item: Share.Entity.FilesItem) {
      if (item.pc === props.pickCode)
        return

      emit('play', item)
    }

    /** 按数据索引定位，目标项可能尚未挂载。 */
    async function scroll(withAnimation = true) {
      await nextTick()
      const index = items.value.findIndex(item => item.pc === props.pickCode)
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
        && props.playlist.state?.data.some(item => item.pc === props.pickCode)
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
          <div class="flex h-[calc(100%-var(--app-playlist-header-height))] h-full flex-col gap-5 overflow-y-auto px-(--app-playlist-space) pt-[var(--app-playlist-header-height)] [--ui-scrollbar-track-inset-start:var(--app-playlist-header-height)]">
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
          <div class="flex h-[calc(100%-var(--app-playlist-header-height))] h-full flex-col gap-5 overflow-y-auto px-(--app-playlist-space) pt-[var(--app-playlist-header-height)] [--ui-scrollbar-track-inset-start:var(--app-playlist-header-height)]">
            <div class="skeleton h-24 w-full rounded-lg" />
          </div>
        )
      }

      return (
        <div
          ref={content}
          role="region"
          aria-label="播放列表内容"
          tabindex={0}
          class={[
            scrollbar(),
            'flex h-[calc(100%-var(--app-playlist-header-height))] h-full flex-col gap-5 overflow-y-auto px-(--app-playlist-space) pt-[var(--app-playlist-header-height)] [--ui-scrollbar-track-inset-start:var(--app-playlist-header-height)]',
          ]}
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
      )
    }

    return () => {
      const count = props.playlist.state?.data.length ?? 0

      return (
        <div class="text-base-content relative box-border flex h-full flex-col [--app-playlist-header-height:calc(var(--spacing)*16+var(--app-playlist-handle-space,0rem))] [--app-playlist-space:calc(var(--spacing)*4)]">
          <div
            data-app-playlist-header
            class="app-playlist__header ui-z-raised text-base-content absolute inset-x-0 top-0 flex h-(--app-playlist-header-height) flex-shrink-0 items-center justify-between px-(--app-playlist-space) pt-[calc(var(--spacing)*4+var(--app-playlist-handle-space,0rem))] pb-4"
          >
            <div class="flex items-center gap-2.5 text-xl font-medium tracking-tight">
              <Icon name={I.PLAYLIST} class="size-10" />
              播放列表
              {count > 0 && (
                <span class="text-base-content/70 text-sm tracking-wide">
                  (
                  {count}
                  )
                </span>
              )}
            </div>
            <Button
              variant="ghost"
              shape="circle"
              aria-label="关闭播放列表"
              title="关闭播放列表"
              onClick={() => emit('close')}
            >
              <Icon name={I.CLOSE} class="size-6" />
            </Button>
          </div>

          {body()}
        </div>
      )
    }
  },
})

export default Playlist
