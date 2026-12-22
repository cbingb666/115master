import type { Share } from '@115master/drive115'
import type { PropType, Ref } from 'vue'
import type { LocationCatalog } from './locations/locationCatalog'
import type { FileBrowserRuntime } from './runtime'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import type { HistoryNav, NavEntry } from '@/hooks/useDriveNav/types'
import { PopupHost, scrollbar } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed, defineComponent, ref, shallowReactive, shallowRef, watch, watchEffect } from 'vue'
import { useStackNav } from '@/hooks/useDriveNav/useStackNav'
import FileBrowserView from './FileBrowserView'
import FileBrowserLocations from './locations/FileBrowserLocations'
import { provideFileBrowserRuntime } from './runtime'

/** 弹窗的每次目录访问保留独立视图；外部确认目标与分页只跟随当前访问。 */
export default defineComponent({
  name: 'FileBroswer',
  props: {
    title: { type: String, required: true },
    defaultCid: { type: String, default: '0' },
    cid: { type: Object as PropType<Ref<string>>, required: true },
    page: Object as PropType<Ref<number>>,
    size: Object as PropType<Ref<number>>,
    mode: { type: Object as PropType<Ref<DriveListMode>>, required: true },
    total: Object as PropType<Ref<number>>,
    keyword: Object as PropType<Ref<string>>,
    currentPathRef: Object as PropType<Ref<Partial<Share.Entity.PathItem>[] | null>>,
    nav: Object as PropType<HistoryNav>,
    locations: { type: Object as PropType<LocationCatalog>, required: true },
    runtime: { type: Object as PropType<FileBrowserRuntime>, required: true },
    emptyTitle: String,
    fileExtensions: Array as PropType<readonly string[]>,
    onPickFile: Function as PropType<(file: Share.Entity.FileItem) => void>,
  },
  setup(props) {
    provideFileBrowserRuntime(props.runtime)
    props.runtime.setupPage?.()
    const nav = props.nav ?? useStackNav(props.defaultCid)
    const pageSize = props.runtime.usePageSize()
    const loadMode = props.runtime.useLoadMode()
    const isMobile = useBreakpoints(breakpointsTailwind).smaller('sm')
    const shortcuts = computed(() => props.locations.groups.value.find(group => group.key === 'shortcuts')?.items)
    const emptyAvatars = shallowRef<Readonly<Record<string, string | undefined>>>(Object.create(null))
    const locationAvatars = props.runtime.useLocationAvatars?.(() => shortcuts.value?.map(item => item.label) ?? []) ?? emptyAvatars
    let initialized = false
    function visit(entry: NavEntry) {
      const first = !initialized
      initialized = true
      const initialKeyword = first ? props.keyword?.value ?? '' : ''
      return {
        entry,
        nav: { ...nav, cid: entry.cid, area: entry.area },
        cid: ref(entry.cid.value),
        page: shallowRef(first ? props.page?.value ?? 1 : 1),
        size: shallowRef(first && props.size ? props.size.value : pageSize.value),
        mode: shallowRef(first ? props.mode.value : loadMode.value),
        total: shallowRef(0),
        keyword: ref(initialKeyword),
        keywordInput: ref(initialKeyword),
        path: shallowRef<Partial<Share.Entity.PathItem>[] | null>(null),
        openLocation: (cid: string) => openLocation(cid, entry),
      }
    }
    const visits = shallowReactive(new Map<number, ReturnType<typeof visit>>())
    watch(nav.entries, (entries) => {
      const retained = new Set(entries.map(entry => entry.id))
      visits.forEach((_value, id) => {
        if (!retained.has(id))
          visits.delete(id)
      })
      entries.forEach((entry) => {
        if (!visits.has(entry.id))
          visits.set(entry.id, visit(entry))
      })
    }, { immediate: true, flush: 'sync' })
    const current = computed(() => nav.current.value && visits.get(nav.current.value.id))
    const activeLocationCid = computed(() => current.value?.keyword.value ? '' : current.value?.entry.cid.value ?? '')
    props.runtime.useRootScroll?.(() => current.value?.entry.active.value === true)
    let syncing = false
    watch(() => props.page?.value, (value) => {
      if (!syncing && value !== undefined && current.value)
        current.value.page.value = value
    }, { flush: 'sync' })
    watch(() => props.size?.value, (value) => {
      if (!syncing && value !== undefined && current.value)
        current.value.size.value = value
    }, { flush: 'sync' })
    watch(() => props.mode.value, (value) => {
      if (!syncing && current.value)
        current.value.mode.value = value
    }, { flush: 'sync' })
    watch(() => props.keyword?.value, (value) => {
      if (!syncing && value !== undefined && current.value)
        current.value.keyword.value = value
    }, { flush: 'sync' })
    watchEffect(() => {
      const active = current.value
      if (!active)
        return
      syncing = true
      props.cid.value = active.cid.value
      props.mode.value = active.mode.value
      if (props.page)
        props.page.value = active.page.value
      if (props.size)
        props.size.value = active.size.value
      if (props.total)
        props.total.value = active.total.value
      if (props.keyword)
        props.keyword.value = active.keyword.value
      if (props.currentPathRef)
        props.currentPathRef.value = active.path.value
      syncing = false
    }, { flush: 'sync' })

    function openLocation(cid: string, from = current.value?.entry) {
      const active = current.value
      if (!active?.entry.active.value || from !== active.entry)
        return
      if (active.keywordInput.value.trim() || active.keyword.value.trim() || cid !== active.entry.cid.value)
        nav.push(cid)
    }

    return () => (
      <PopupHost class="relative flex h-full min-h-0 flex-col sm:flex-row" data-app-file-browser-history>
        {!isMobile.value && (
          <aside class="app-dialog-sider hidden min-h-0 w-52 shrink-0 flex-col sm:flex">
            <h2 tabindex={-1} data-file-browser-title class="flex h-11 shrink-0 items-center truncate px-6 text-base font-medium">
              {props.title}
            </h2>
            <FileBrowserLocations
              class={[...scrollbar('sm'), 'min-h-0 flex-1 overflow-y-auto overscroll-y-contain']}
              data-ui-scrollbar-scroll-only=""
              activeCid={activeLocationCid.value}
              groups={props.locations.groups.value}
              avatars={locationAvatars.value}
              variant="rail"
              onOpen={openLocation}
              onRetry={key => void props.locations.retry(key)}
            />
          </aside>
        )}
        <div class="relative min-h-0 min-w-0 flex-1">
          {[...visits.values()].map(visit => (
            <div
              key={visit.entry.id}
              data-app-file-browser-entry={visit.entry.id}
              data-app-file-browser-active={visit.entry.active.value ? 'true' : 'false'}
              inert={!visit.entry.active.value}
              aria-hidden={!visit.entry.active.value || undefined}
              class={[
                'file-browser__main absolute inset-0 flex min-h-0 min-w-0 flex-col transition-none',
                visit.entry.active.value ? 'pointer-events-auto visible opacity-100' : 'pointer-events-none invisible opacity-0',
              ]}
              style={{ contentVisibility: visit.entry.active.value ? 'visible' : 'hidden' }}
            >
              <FileBrowserView
                title={props.title}
                nav={visit.nav}
                active={visit.entry.active.value}
                refresh={visit.entry.refresh.value}
                cid={visit.cid}
                page={visit.page}
                size={visit.size}
                mode={visit.mode}
                total={visit.total}
                keyword={visit.keyword}
                keywordInput={visit.keywordInput}
                currentPathRef={visit.path}
                locations={props.locations}
                locationAvatars={locationAvatars}
                runtime={props.runtime}
                onOpenLocation={visit.openLocation}
                isMobile={isMobile.value}
                emptyTitle={props.emptyTitle}
                fileExtensions={props.fileExtensions}
                onPickFile={props.onPickFile}
              />
            </div>
          ))}
        </div>
      </PopupHost>
    )
  },
})
