import type { Share } from '@115master/drive115'
import type { ComponentPublicInstance, PropType } from 'vue'
import type { LocationCatalog } from './locations/locationCatalog'
import {
  Button,
  DialogHeader,
  DrawerHeader,
  DrawerTitle,
  FileName,
  Loading,
  PanelScrollArea,
  PopupHost,
  scrollbar,
  StatusFeedback,
  Tooltip,
  useModal,
} from '@115master/ui'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed, defineComponent, onMounted, ref, shallowRef } from 'vue'
import FilePath from '@/components/FilePath/FilePath'
import LocationIcon from '@/components/LocationIcon/LocationIcon'
import { useFixedHeaderHeight } from '@/hooks/useFixedHeaderHeight'
import { I, Icon } from '@/icons'
import FileBrowserLocations from './locations/FileBrowserLocations'

export interface FolderPickerEntry {
  cid: string
  name: string
}

export interface FolderPickerListing {
  path: FolderPickerEntry[]
  folders: FolderPickerEntry[]
  nextOffset?: number
}

export interface FolderPickerSelection {
  cid: string
  path: FolderPickerEntry[]
}

function toPathItems(entries: readonly FolderPickerEntry[]): Share.Entity.PathItem[] {
  return entries.map((entry, index) => {
    const parent = index > 0 ? entries[index - 1]!.cid : '0'
    return {
      cid: entry.cid,
      name: entry.name,
      pid: parent,
      aid: '1',
      p_cid: parent,
      isp: '',
      iss: '',
      fv: '',
      fvs: '',
    }
  })
}

/**
 * 轻量化只读目录选择面板：复用 FileBroswer 的共享导航、侧栏位置与视觉规范，
 * 通过注入的只读 load 适配器浏览目录，不依赖站内写操作、localStorage 或 drive115Instance。
 */
export default defineComponent({
  name: 'FolderPickerPanel',

  props: {
    title: {
      type: String,
      required: true,
    },
    initialCid: {
      type: String,
      default: '0',
    },
    emptyTitle: {
      type: String,
      default: '没有子文件夹',
    },
    locations: {
      type: Object as PropType<LocationCatalog>,
      required: true,
    },
    load: {
      type: Function as PropType<(cid: string, offset: number) => Promise<FolderPickerListing | string>>,
      required: true,
    },
    onStateChange: {
      type: Function as PropType<(state: { selection?: FolderPickerSelection, busy: boolean, error: string }) => void>,
      required: true,
    },
  },

  setup(props) {
    const modal = useModal()
    const isMobile = useBreakpoints(breakpointsTailwind).smaller('sm')
    const headerRef = shallowRef<ComponentPublicInstance>()
    const headerHeight = useFixedHeaderHeight(headerRef, () => true)
    const scrollStyle = computed(() => headerHeight.value === undefined
      ? undefined
      : { '--file-browser-header-height': `${headerHeight.value}px` })
    const listing = shallowRef<FolderPickerListing>()
    const currentCid = ref(props.initialCid || '0')
    const loading = ref(false)
    const loadingMore = ref(false)
    const error = ref('')
    let requestToken = 0

    const pathItems = computed(() => toPathItems(listing.value?.path ?? []))
    const parentCid = computed(() => {
      const path = listing.value?.path
      if (!path || path.length < 2)
        return undefined
      return path[path.length - 2]?.cid
    })
    const activeCid = computed(() => listing.value?.path[listing.value.path.length - 1]?.cid ?? currentCid.value)

    function notifyState() {
      const current = listing.value
      const target = current?.path[current.path.length - 1]
      props.onStateChange({
        selection: target && !error.value
          ? { cid: target.cid, path: current.path }
          : undefined,
        busy: loading.value || loadingMore.value,
        error: error.value,
      })
    }

    async function browse(cid: string, offset = 0) {
      const token = ++requestToken
      const appending = offset > 0
      if (appending) {
        loadingMore.value = true
      }
      else {
        currentCid.value = cid
        loading.value = true
      }
      error.value = ''
      notifyState()

      try {
        const result = await props.load(cid, offset)
        if (token !== requestToken)
          return
        if (typeof result === 'string') {
          error.value = result
          return
        }
        if (appending && listing.value) {
          listing.value = {
            ...result,
            folders: listing.value.folders.concat(result.folders),
          }
        }
        else {
          listing.value = result
        }
      }
      catch {
        if (token !== requestToken)
          return
        error.value = '目录读取失败，请重试'
      }
      finally {
        if (token === requestToken) {
          loading.value = false
          loadingMore.value = false
          notifyState()
        }
      }
    }

    function openLocationsSheet() {
      const instance = modal.open({
        surface: 'drawer',
        label: '选择位置',
        keepPreviousVisible: true,
        placement: 'bottom',
        size: 'lg',
        initialFocus: '[data-file-browser-locations="sheet"] button[aria-current="location"]',
        content: () => (
          <section class="flex min-h-0 flex-1 flex-col">
            <DrawerHeader>
              <DrawerTitle>选择位置</DrawerTitle>
            </DrawerHeader>
            <PanelScrollArea density="compact" inset="none" class="flex-1 overscroll-y-contain bg-(--ui-surface-bg)">
              <FileBrowserLocations
                activeCid={activeCid.value}
                groups={props.locations.groups.value}
                variant="sheet"
                onOpen={(cid) => {
                  instance.close()
                  void browse(cid, 0)
                }}
                onRetry={key => void props.locations.retry(key)}
              />
            </PanelScrollArea>
          </section>
        ),
      })
      void instance.closed.catch(() => undefined)
    }

    function renderTrail() {
      return (
        <div
          class={[
            'flex min-w-0 items-center gap-2',
            isMobile.value ? 'px-4 pb-2' : 'flex-1',
          ]}
        >
          <FilePath
            capsule
            class="min-w-0 flex-1"
            variant="ghost"
            path={pathItems.value}
            icon={activeCid.value === '0' ? I.ALL_FILE : I.FILE_FOLDER}
            parent={parentCid.value}
            fallback={loading.value ? undefined : '选择保存位置'}
            onNavigate={cid => void browse(cid, 0)}
            data-file-browser-path
            v-slots={{
              actions: () => (
                <Tooltip content="刷新">
                  <Button
                    aria-label="刷新"
                    variant="ghost"
                    size="sm"
                    shape="circle"
                    class="enabled:ui-text-muted enabled:hover:text-base-content enabled:focus-visible:text-base-content shrink-0"
                    disabled={loading.value || loadingMore.value}
                    onClick={() => void browse(activeCid.value, 0)}
                  >
                    <Icon size="sm" name={I.RESTART} aria-hidden="true" />
                  </Button>
                </Tooltip>
              ),
              default: () => isMobile.value && (
                <Tooltip content="选择位置">
                  <Button
                    aria-haspopup="dialog"
                    aria-label="选择位置"
                    variant="ghost"
                    shape="circle"
                    class="ml-auto shrink-0"
                    onClick={openLocationsSheet}
                  >
                    <Icon name={I.ALL_FILE} size="sm" />
                  </Button>
                </Tooltip>
              ),
            }}
          />
        </div>
      )
    }

    onMounted(() => {
      void browse(props.initialCid || '0', 0)
    })

    return () => (
      <div class="file-browser h-[calc(min(44rem,calc(100dvh-1rem))-2px)] sm:h-[min(42rem,calc(100dvh-11rem))]">
        <PopupHost class="relative flex h-full min-h-0 flex-col sm:flex-row">
          {!isMobile.value && (
            <aside class="app-dialog-sider hidden min-h-0 w-52 shrink-0 flex-col sm:flex">
              <h2 tabindex={-1} data-file-browser-title class="flex h-11 shrink-0 items-center truncate px-6 text-base font-medium">
                {props.title}
              </h2>
              <FileBrowserLocations
                class={[...scrollbar('sm'), 'min-h-0 flex-1 overflow-y-auto overscroll-y-contain']}
                data-ui-scrollbar-scroll-only=""
                activeCid={activeCid.value}
                groups={props.locations.groups.value}
                variant="rail"
                onOpen={cid => void browse(cid, 0)}
                onRetry={key => void props.locations.retry(key)}
              />
            </aside>
          )}
          <div class="file-browser__main relative flex min-h-0 min-w-0 flex-1 flex-col">
            <DialogHeader ref={headerRef} class="file-browser__header">
              <div class="relative flex min-h-15 items-center">
                {isMobile.value && (
                  <h2
                    tabindex={-1}
                    data-file-browser-title
                    class="ui-z-raised flex h-15 min-w-0 flex-1 items-center truncate px-6 text-base font-medium"
                  >
                    {props.title}
                  </h2>
                )}
                {!isMobile.value && (
                  <div class="ui-z-raised flex h-15 min-w-0 flex-1 items-center gap-4 px-6">
                    {renderTrail()}
                  </div>
                )}
              </div>
              {isMobile.value && renderTrail()}
            </DialogHeader>

            <div
              class={[
                ...scrollbar('md', 'native'),
                'file-browser__scroll relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain',
              ]}
              style={scrollStyle.value}
              data-file-browser-scroll
              data-ui-scrollbar-scroll-only=""
            >
              {loading.value && !listing.value
                ? (
                    <div class="flex flex-1 items-center justify-center py-12">
                      <Loading variant="text" size="sm" label="正在读取目录…" />
                    </div>
                  )
                : error.value
                  ? (
                      <div class="flex flex-1 items-center justify-center px-6 py-10">
                        <StatusFeedback
                          status="error"
                          layout="page"
                          message={error.value}
                          retryLabel="重试"
                          retryDisabled={loading.value}
                          retryLoading={loading.value}
                          onRetry={() => void browse(currentCid.value, 0)}
                        />
                      </div>
                    )
                  : listing.value && listing.value.folders.length === 0
                    ? (
                        <div class="flex flex-1 items-center justify-center px-6 py-12">
                          <p class="ui-text-muted text-sm">{props.emptyTitle}</p>
                        </div>
                      )
                    : listing.value && (
                      <div class="flex flex-col gap-1 px-4 pt-2 pb-4 sm:px-6">
                        <ul aria-label="子文件夹" class="flex flex-col gap-0.5">
                          {listing.value.folders.map(folder => (
                            <li key={folder.cid}>
                              <button
                                type="button"
                                disabled={loading.value}
                                class="hover:bg-base-content/5 active:bg-base-content/10 focus-visible:ring-primary flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
                                onClick={() => void browse(folder.cid, 0)}
                              >
                                <LocationIcon icon={I.FILE_FOLDER} size="lg" />
                                <FileName class="min-w-0 flex-1 font-medium" name={folder.name} directory />
                                <Icon class="text-base-content/35 shrink-0" name={I.RIGHT} size="sm" aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                        {listing.value.nextOffset !== undefined && (
                          <div class="mt-2 flex justify-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={loading.value || loadingMore.value}
                              loading={loadingMore.value}
                              onClick={() => void browse(activeCid.value, listing.value!.nextOffset!)}
                            >
                              {loadingMore.value ? '正在加载…' : '加载更多'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
            </div>
          </div>
        </PopupHost>
      </div>
    )
  },
})
