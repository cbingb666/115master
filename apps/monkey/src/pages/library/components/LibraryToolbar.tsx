import { useToast } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { useRouter } from 'vue-router'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { librarySortLabel, nextLibrarySort } from '../model'
import { libraryUi, toggleLibraryImmersive } from '../state'
import { useLibraryDataStore } from '../store'

export default defineComponent({
  name: 'LibraryToolbar',
  props: {
    mode: {
      type: String as () => 'home' | 'detail',
      default: 'home',
    },
    title: {
      type: String,
      default: '',
    },
  },
  setup(props) {
    const router = useRouter()
    const toast = useToast()
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const openPreferences = usePreferencesDialog()

    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const onboardingPreview = computed(() => enabled.value && libraryUi.onboardingPreview)
    const scanning = computed(() => {
      const snapshot = mediaLibrary.snapshot
      return snapshot.enabled && (
        snapshot.syncing
        || snapshot.indexPhase === 'scanning_full'
        || snapshot.indexPhase === 'syncing_incremental'
        || mediaLibrary.displayState === 'building'
      )
    })
    const scanPercent = computed(() => {
      const snapshot = mediaLibrary.snapshot
      const percent = mediaLibrary.percent
      if (percent !== undefined)
        return percent
      const denominator = snapshot.progressTotal ?? snapshot.counts.presentFiles
      if (!snapshot.enabled || denominator <= 0)
        return undefined
      return Math.max(0, Math.min(99, Math.floor((snapshot.counts.processed / denominator) * 100)))
    })
    const scanLabel = computed(() => {
      if (!enabled.value)
        return '扫描与匹配'
      if (scanning.value) {
        const percent = scanPercent.value
        return percent !== undefined ? `匹配中 ${percent}%` : '匹配中'
      }
      return '扫描与匹配'
    })

    function goHome() {
      void router.push({ name: 'library' })
    }

    function openScanPanel() {
      mediaLibrary.openPanel('home')
    }

    async function refreshLibrary() {
      mediaLibrary.triggerIncrementalSync({ reason: 'manual' }).catch(() => {})
      await data.refresh()
      toast.info('已刷新影库')
    }

    return () => (
      <header class="lib-toolbar" data-app-library-toolbar="" data-mode={props.mode}>
        <div class="lib-toolbar__inner">
          {props.mode === 'detail' && (
            <button
              type="button"
              class="lib-icon-btn"
              data-action="back-home"
              aria-label="返回影库"
              title="返回影库"
              onClick={goHome}
            >
              <Icon name={I.CHEVRON_LEFT} />
            </button>
          )}
          <div class="lib-pill">
            <Icon name={I.MEDIA_LIBRARY} class="lib-pill__icon" aria-hidden="true" />
            {props.mode === 'detail'
              ? (
                  <>
                    <button type="button" class="lib-pill__link" onClick={goHome}>影库</button>
                    <Icon name={I.CHEVRON_RIGHT} size="xs" class="lib-pill__chev" aria-hidden="true" />
                    <b class="lib-pill__title" title={props.title}>{props.title}</b>
                  </>
                )
              : (
                  <>
                    <b>影库</b>
                    {enabled.value && (
                      <button
                        type="button"
                        class="lib-pill__refresh"
                        data-action="refresh-library"
                        aria-label="刷新影库"
                        title="刷新影库"
                        disabled={data.refreshing}
                        onClick={() => void refreshLibrary()}
                      >
                        <Icon name={I.RESTART} size="xs" class={data.refreshing ? 'animate-spin' : undefined} aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
          </div>
          <div class="lib-toolbar__spacer" />
          {props.mode === 'home' && enabled.value && !onboardingPreview.value && (
            <>
              <label class="lib-search">
                <Icon name={I.SEARCH} size="sm" class="lib-search__icon" aria-hidden="true" />
                <input
                  id="libSearchInput"
                  type="search"
                  value={libraryUi.query}
                  placeholder="搜索影片、演员、文件名"
                  autocomplete="off"
                  spellcheck={false}
                  aria-label="搜索影库"
                  onInput={(event: Event) => libraryUi.query = (event.target as HTMLInputElement).value}
                />
                {libraryUi.query && (
                  <button
                    type="button"
                    class="lib-search__clear"
                    aria-label="清除搜索"
                    onClick={() => libraryUi.query = ''}
                  >
                    <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                  </button>
                )}
              </label>
              <button
                type="button"
                class="lib-tb-btn"
                data-action="cycle-sort"
                title="切换排序"
                aria-label={`切换排序，当前：${librarySortLabel(libraryUi.sort)}`}
                onClick={() => libraryUi.sort = nextLibrarySort(libraryUi.sort)}
              >
                <Icon name={I.SORT} size="sm" aria-hidden="true" />
                <span>{librarySortLabel(libraryUi.sort)}</span>
              </button>
            </>
          )}
          <button
            type="button"
            class={['lib-tb-btn', libraryUi.immersive && 'is-on']}
            data-action="toggle-immersive"
            title={libraryUi.immersive ? '退出沉浸模式' : '隐藏侧栏，用整屏逛影库'}
            aria-pressed={libraryUi.immersive}
            onClick={toggleLibraryImmersive}
          >
            <Icon name={libraryUi.immersive ? I.LIBRARY_EXIT_IMMERSIVE : I.LIBRARY_IMMERSIVE} size="sm" aria-hidden="true" />
            <span>{libraryUi.immersive ? '退出沉浸' : '沉浸模式'}</span>
          </button>
          <button
            type="button"
            class={['lib-tb-btn', scanning.value && 'is-busy']}
            data-action="open-panel"
            aria-label={scanLabel.value}
            onClick={openScanPanel}
          >
            <span class={['lib-dot', scanning.value ? 'is-busy' : 'is-ok']} aria-hidden="true" />
            <span>{scanLabel.value}</span>
          </button>
          <button
            type="button"
            class="lib-icon-btn"
            data-action="open-prefs"
            aria-label="偏好设置"
            title="偏好设置"
            onClick={() => openPreferences(['library'])}
          >
            <Icon name={I.SETTINGS} />
          </button>
        </div>
      </header>
    )
  },
})
