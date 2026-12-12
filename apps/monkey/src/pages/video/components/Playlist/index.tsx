import type { Share } from '@115master/drive115'
import type { PanelScrollAreaHandle } from '@115master/ui'
import type { PropType } from 'vue'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { DrawerCloseButton, DrawerHeader, DrawerHeaderStart, DrawerTitle, PanelScrollArea, Pill, Skeleton, useReducedMotion } from '@115master/ui'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, nextTick, shallowRef, watch } from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import PlaylistItem from './item'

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
    const viewport = shallowRef<PanelScrollAreaHandle>()
    const content = computed(() => viewport.value?.element)
    const reducedMotion = useReducedMotion()
    let smoothTarget: string | undefined
    const margin = shallowRef(0)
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
    const headerHeight = computed(() => viewport.value?.headerHeight)
    const layoutReady = computed(() => !!headerHeight.value && !!list.value.scrollRect?.height)

    function updateMargin() {
      margin.value = content.value ? Number.parseFloat(getComputedStyle(content.value).paddingTop) || 0 : 0
    }

    /** 头部高度会改变滚动区的内边距，复用面板和虚拟列表的测量结果，避免再次观察内容区。 */
    watch([content, headerHeight, () => list.value.scrollRect], updateMargin, { flush: 'post' })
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

    /** 头部和视口都测量完成后再居中，普通条目更新不改变滚动位置。 */
    watch(
      () => props.playlist.isReady && !props.playlist.isLoading
        && layoutReady.value
        && currentIndex.value >= 0
        ? props.pickCode
        : undefined,
      (current, previous) => {
        if (current)
          void scroll(!!previous)
      },
      { immediate: true },
    )

    const loading = computed(() => !props.playlist.error && (props.playlist.isLoading || !props.playlist.isReady))

    function body() {
      if (props.playlist.error) {
        return (
          <ErrorStatusFeedback
            error={props.playlist.error}
            title="播放列表错误"
            detailLabel="查看播放列表错误"
          />
        )
      }

      if (loading.value) {
        return (
          <>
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
          </>
        )
      }

      return (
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
      )
    }

    return () => {
      const count = items.value.length

      return (
        <div class="app-playlist text-base-content relative box-border flex h-full min-h-0 flex-col">
          <PanelScrollArea
            ref={viewport}
            role={loading.value ? 'status' : 'region'}
            aria-label={loading.value ? undefined : '播放列表内容'}
            tabindex={loading.value ? undefined : 0}
            class="flex flex-1 flex-col gap-5"
          >
            {{
              header: () => (
                <DrawerHeader data-app-playlist-header="">
                  <DrawerHeaderStart>
                    <DrawerTitle>播放列表</DrawerTitle>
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
                  </DrawerHeaderStart>
                  <DrawerCloseButton label="关闭播放列表" onClick={() => emit('close')} />
                </DrawerHeader>
              ),
              default: body,
            }}
          </PanelScrollArea>
        </div>
      )
    }
  },
})

export default Playlist
