import { getActivePinia } from 'pinia'
import { computed, defineComponent, inject, ref } from 'vue'
import { siderDrawerCloseKey } from '@/components/Sider/drawerClose'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'

/**
 * 侧栏固定六态「影库」管理行（位于网盘容量卡上方，桌面侧栏与移动抽屉共用）：
 * 六态严格优先级：未开启 → 需处理 → 已暂停 → 构建中（扫描中 → 整数百分比）→ 等待自动重试 → 已就绪（右侧留空仅保留尾箭头）
 */
export const MediaLibrarySiderRow = defineComponent({
  name: 'MediaLibrarySiderRow',
  setup() {
    if (!getActivePinia())
      return () => null

    const mediaLibrary = useMediaLibraryStore()
    const closeDrawer = inject(siderDrawerCloseKey, undefined)
    const buttonRef = ref<HTMLButtonElement | null>(null)

    const statusMeta = computed(() => {
      const state = mediaLibrary.displayState
      if (state === 'unopened')
        return { text: '未开启', spoken: '未开启', tone: 'muted' as const, icon: undefined }
      if (state === 'error')
        return { text: '需处理', spoken: '需处理', tone: 'warn' as const, icon: I.MEDIA_LIBRARY_WARN }
      if (state === 'paused')
        return { text: '已暂停', spoken: '已暂停', tone: 'muted' as const, icon: I.PAUSE }
      if (state === 'building') {
        if (mediaLibrary.snapshot.indexPhase === 'scanning_full')
          return { text: '扫描中', spoken: '扫描中', tone: 'primary' as const, icon: undefined }
        const pct = mediaLibrary.percent
        const label = pct !== undefined ? `${pct}%` : '扫描中'
        return { text: label, spoken: label, tone: 'primary' as const, icon: undefined }
      }
      if (state === 'retrying') {
        const retrying = mediaLibrary.snapshot.counts.retrying
        const label = `${retrying} 项重试`
        return { text: label, spoken: `${retrying} 项等待自动重试`, tone: 'primary' as const, icon: I.RESTART }
      }
      return { text: '', spoken: '已就绪', tone: 'muted' as const, icon: undefined }
    })

    function handleOpen() {
      if (closeDrawer) {
        void closeDrawer().then(() => {
          mediaLibrary.openPanel('home', buttonRef.value)
        })
        return
      }
      mediaLibrary.openPanel('home', buttonRef.value)
    }

    return () => (
      <button
        id="app-media-library-sider-btn"
        ref={buttonRef}
        type="button"
        data-media-library-sider=""
        data-media-library-state={mediaLibrary.displayState}
        class={[
          'focus-visible:outline-primary mt-2.5 mb-1.5 flex h-10.5 w-full flex-none cursor-pointer items-center gap-2.5 rounded-lg px-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 [@media(pointer:coarse)]:min-h-11',
          mediaLibrary.panelOpen
            ? 'bg-primary/10 text-primary font-medium'
            : 'hover:bg-base-content/5 text-base-content',
        ]}
        aria-label={`影库，${statusMeta.value.spoken}，打开管理面板`}
        aria-expanded={mediaLibrary.panelOpen}
        aria-controls="app-media-library-panel"
        onClick={handleOpen}
      >
        <span class={['flex size-5 shrink-0 items-center justify-center', !mediaLibrary.panelOpen && 'ui-text-muted']}>
          <Icon name={I.MEDIA_LIBRARY} size="md" aria-hidden="true" />
        </span>
        <span class="min-w-0 flex-1 truncate">影库</span>
        <span
          data-media-library-sider-status=""
          aria-live="polite"
          class={[
            'inline-flex shrink-0 items-center gap-1 text-xs tabular-nums',
            statusMeta.value.tone === 'warn'
              ? 'ml-status-warn'
              : statusMeta.value.tone === 'primary'
                ? 'text-primary'
                : 'ui-text-muted',
          ]}
        >
          {statusMeta.value.icon && (
            <Icon name={statusMeta.value.icon} size="xs" aria-hidden="true" />
          )}
          {statusMeta.value.text && <span>{statusMeta.value.text}</span>}
        </span>
        <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
      </button>
    )
  },
})

export default MediaLibrarySiderRow
