import type { Share } from '@115master/drive115'
import type { SubtitlePreviewItem } from '@115master/player-features'
import type { ActionMenuGroup, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import type { NfoPreviewState } from './useNfoPreview'
import type { DriveEntry } from '@/app/driveHistory'
import type { FileListHandle } from '@/components/FileList/FileList'
import type { UploadDestination } from '@/uploads/destination'
import { SubtitlePreview } from '@115master/player-ui'
import { isEditableElement, isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { ActionMenu, ActionRow, Button, Dialog, DndMonitor, Drawer, Empty, errorFeedback, FieldGroup, FieldRow, FileName, FloatingDock, Header, HeaderEnd, HeaderStart, Loading, NavigationStack, Pagination, ResponsivePanel, scrollbar, SegmentedControl, SelectionHeader, StatusFeedback, Tooltip, useModalMonitor, useToast } from '@115master/ui'
import { createSharedComposable, useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, inject, nextTick, onUnmounted, ref, shallowRef, Teleport, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import { useSiderFileActions } from '@/app/DriveLayout'
import { requestDriveListFocus } from '@/app/driveListFocus'
import { setDrivePreviewPresence } from '@/app/drivePreview'
import { galleryHeader } from '@/app/galleryHeader'
import { useAppModal } from '@/app/modal'
import { warmVideoPage } from '@/app/routes'
import { useSpaceReady } from '@/app/spaceReady'
import {
  ActionBar,
  FileFilterSelector,
  FileItem,
  FileList,
  FileNewFolderButton,
  FilePath,
  FileSortSelector,
  FileViewType,
  FilterOptions,
  Main,
  SortOptions,
  TagFilterOptions,
  TagFilterSelector,
  useFilePreview,
  useFileSelection,
  VIEW_TYPE_OPTIONS,
} from '@/components'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import FileIcon from '@/components/FileIcon/FileIcon'
import FilePageSizeField from '@/components/FilePageSizeField'
import { FAVORITE_ONLY_LABEL, getFileFilterPresentation, getSortOptions, SORT_OPTIONS } from '@/components/FileSortSelector/config'
import DriveLayoutMenu from '@/components/FileViewType/DriveLayoutMenu'
import SearchPalette from '@/components/GlobalSearch/SearchPalette'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import LocationRefresh from '@/components/LocationCapsule/LocationRefresh'
import UploadDropzone from '@/components/Uploads/UploadDropzone'
import { ALL_FILES_LABEL, PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { basicView, DRIVE_VIEWS, useDriveView } from '@/gallery/useDriveView'
import { useGalleryDirectory } from '@/gallery/useGalleryDirectory'
import { useGalleryRows } from '@/gallery/useGalleryRows'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { useAppCompact } from '@/hooks/useAppCompact'
import { useDriveAction } from '@/hooks/useDriveAction'
import { useDriveFolderNames } from '@/hooks/useDriveFolderNames'
import { useFixedHeaderHeight } from '@/hooks/useFixedHeaderHeight'
import { createSearch, useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useRestoreDriveScroll } from '@/hooks/useRestoreDriveScroll'
import { usePreviewShortcuts } from '@/hooks/useShortcutPreferences'
import { I, Icon } from '@/icons'
import { resolveLibraryReturnPath } from '@/pages/library/routeState'
import { libraryVisitHistory } from '@/pages/library/visitHistory'
import { locateMovedFile } from '@/pages/recent/folder'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { subtitleSourceLabel } from '@/pages/video/data/subtitleSourceLabel'
import { prepareVideoIntent } from '@/pages/video/data/videoOpenIntent'
import { useDriveStore } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import { useUserAqStore } from '@/store/userAq'
import { isActivelyTranscoding } from '@/transcode'
import { splitDestinationPath } from '@/uploads/destination'
import { dropped } from '@/uploads/entries'
import { uploads } from '@/uploads/runtime'
import { actionIcon } from '@/utils/action'
import { decodeSubtitleText } from '@/utils/encoding'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { canPreviewInDrive, openFilesItem } from '@/utils/openFilesItem'
import { searchFilters, searchIssue } from '@/utils/searchFilters'
import { NfoPreview } from './NfoPreview'
import { useDeleteCurrentFolder } from './useDeleteCurrentFolder'
import { useDriveKeyboard } from './useDriveKeyboard'
import { useDrivePageActions } from './useDrivePageActions'
import { useDriveNfoPreview } from './useNfoPreview'
import { usePathMenu } from './usePathMenu'
import { useDriveSubtitlePreview } from './useSubtitlePreview'
import './drive.css'

const COMPACT_ACTION_OVERFLOW = ['top', 'tag', 'shortcut', 'extract', 'accelerate', 'improve', 'info']
const useShortViewport = createSharedComposable(() => useMediaQuery('(max-height: 500px)'))
const useDrawerWide = createSharedComposable(() => useMediaQuery('(min-width: 64rem)'))

const Drive = defineComponent({
  name: 'Drive',
  props: {
    entry: Object as PropType<DriveEntry>,
  },
  setup: (props) => {
    const router = useRouter()
    const history = inject(driveHistoryKey, undefined)
    const store = useDriveStore()
    useSpaceReady(() => store.active && !store.loading && !store.error)
    const browser = useFileBrowserDialog()
    function createVisitUploadRefresh() {
      let runRefresh = store.active ? store.beginRefresh({ activeOnly: true }) : async () => false
      let knownBatches = new Set(uploads.tasks.value.map(task => task.batch))
      const arm = () => {
        runRefresh = store.beginRefresh({ activeOnly: true })
      }
      watch(() => store.active, () => {
        knownBatches = new Set(uploads.tasks.value.map(task => task.batch))
      }, { flush: 'sync' })
      watch(uploads.tasks, (tasks) => {
        if (!store.active)
          return
        const hasNewQueuedBatchForCurrentDir = tasks.some(
          task => !knownBatches.has(task.batch) && task.status === 'queued' && task.target === store.nav.cid,
        )
        knownBatches = new Set(tasks.map(task => task.batch))
        if (hasNewQueuedBatchForCurrentDir)
          arm()
      }, { flush: 'sync' })
      return { arm, capture: () => runRefresh }
    }
    const uploadRefresh = createVisitUploadRefresh()
    watch(() => store.active, (active) => {
      if (active)
        document.title = '115Master'
    }, { immediate: true })
    const canUpload = computed(() => store.nav.area === 'all' && !store.isSearch && !store.query.tags)
    function openUpload() {
      uploads.dialog.value = 'current'
    }
    const currentDestination = computed<UploadDestination | null>(() => {
      if (!store.active || !canUpload.value)
        return null
      const matched = store.path[store.path.length - 1]?.cid === store.nav.cid
      if (!matched && store.nav.cid !== '0' && store.error)
        return null
      const label = matched
        ? store.path.map(item => item.name).join(' / ')
        : store.nav.cid === '0'
          ? ALL_FILES_LABEL
          : '当前目录'
      return { cid: store.nav.cid, label }
    })
    watch(currentDestination, (target, _previous, cleanup) => {
      if (!store.active)
        return
      uploads.location.current.value = target
      cleanup(() => {
        if (uploads.location.current.value === target)
          uploads.location.current.value = null
      })
    }, { immediate: true, flush: 'sync' })
    const dropOverlay = computed(() => {
      const target = currentDestination.value
      if (!target) {
        return {
          prompt: '松开后选择上传目录',
          detail: '当前视图没有固定目录，松手后将先选择保存位置',
          path: undefined,
        }
      }
      const { current, parents } = splitDestinationPath(target.label)
      return {
        prompt: !current || current === '当前目录' ? '松开上传到当前目录' : `松开上传到「${current}」`,
        detail: undefined,
        path: parents.length > 0 ? [...parents, current] : undefined,
      }
    })
    async function pickUploadTarget(): Promise<UploadDestination | undefined> {
      const result = await browser.pick({ intent: 'upload', initialCid: store.nav.cid || '0' })
      if (!result)
        return
      return {
        cid: result.cid,
        label: result.path.map(item => item.name).join(' / ') || ALL_FILES_LABEL,
      }
    }
    async function dropFiles(event: DragEvent) {
      if (!store.active || !event.dataTransfer?.types.includes('Files'))
        return
      event.preventDefault()
      if (uploads.scanning.value)
        return
      const directTarget = currentDestination.value
      if (directTarget) {
        uploadRefresh.arm()
        uploads.open.value = true
      }
      const pendingScan = uploads.scan(progress => dropped(event.dataTransfer!, progress))
        .then(
          entries => ({ ok: true as const, entries }),
          error => ({ ok: false as const, error }),
        )
      if (uploads.ready.value)
        uploads.error.value = ''
      try {
        const target = directTarget ?? await pickUploadTarget()
        if (!target) {
          await pendingScan
          return
        }
        if (!directTarget && target.cid === store.nav.cid)
          uploadRefresh.arm()
        uploads.open.value = true
        const scan = await pendingScan
        if (!scan.ok)
          throw scan.error
        if (scan.entries?.length)
          await uploads.enqueue(scan.entries, target.cid, target.label)
      }
      catch (error) {
        uploads.open.value = true
        uploads.error.value = error instanceof Error ? error.message : String(error)
      }
    }
    let refresh: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = uploads.onCompleted((cid) => {
      if (!store.active || cid !== store.nav.cid)
        return
      const update = uploadRefresh.capture()
      clearTimeout(refresh)
      refresh = setTimeout(() => {
        if (store.active && cid === store.nav.cid)
          void update()
      }, 400)
    })
    onUnmounted(() => {
      unsubscribe()
      clearTimeout(refresh)
    })

    const shortcuts = useShortcutStore()
    const modal = useAppModal()
    const { active: modalActive } = useModalMonitor()
    const search = useGlobalSearch(router)
    const inlineSearch = createSearch(router)
    watch([() => store.active, () => store.route.fullPath], () => inlineSearch.close())
    watch([
      () => store.active,
      () => store.route.path,
      () => store.query.keyword,
      () => JSON.stringify(searchFilters(store.route.query, store.nav.cid)),
    ], () => {
      if (store.active)
        inlineSearch.reset()
    }, { immediate: true })
    watch(search.show, (open) => {
      if (open)
        inlineSearch.close()
    })
    function editSearch(entry?: string) {
      inlineSearch.command.value = entry
      inlineSearch.show.value = true
    }
    const compact = useAppCompact()
    const short = useShortViewport()
    const user = useUserAqStore()
    const account = computed(() => String(user.state?.data?.uid ?? ''))
    const { viewType, ordinary, available } = useDriveView(store, account)
    const currentView = computed(() => DRIVE_VIEWS.find(option => option.value === viewType.value)!)
    const layoutOpen = shallowRef(false)
    const taskHost = shallowRef<HTMLElement>()
    const siderHost = shallowRef<HTMLElement>()
    const mobileGallery = computed(() => store.active && compact.value && viewType.value === 'gallery')
    watch([taskHost, siderHost, () => store.active && viewType.value === 'gallery'], ([task, sider, active], _, cleanup) => {
      if (!active)
        return
      const host = { task, sider }
      galleryHeader.value = host
      cleanup(() => {
        if (galleryHeader.value === host)
          galleryHeader.value = undefined
      })
    }, { flush: 'post', immediate: true })
    function renderTaskHost() {
      return mobileGallery.value && <div ref={taskHost} />
    }
    function renderSiderHost() {
      return mobileGallery.value && <div ref={siderHost} class="shrink-0" />
    }
    const more = ref<'filter' | 'menu' | 'sort' | 'tags' | 'layout'>('menu')
    const moreOpen = ref(false)
    const tagDraft = ref<string[]>([])
    const moreTitle = computed(() => ({
      layout: '切换视图',
      filter: '筛选',
      menu: '更多操作',
      sort: '排序',
      tags: '标签筛选',
    })[more.value])
    const items = computed(() => store.items)
    watch(() => store.active && !user.isLoading && viewType.value !== 'gallery' && !store.loading && items.value.some(item => item.iv === 1), (ready, _, cleanup) => {
      if (!ready || document.hidden)
        return
      if (typeof window.requestIdleCallback === 'function') {
        const idle = window.requestIdleCallback(warmVideoPage)
        cleanup(() => window.cancelIdleCallback(idle))
      }
      else {
        const timer = setTimeout(warmVideoPage, 0)
        cleanup(() => clearTimeout(timer))
      }
    }, { immediate: true, flush: 'post' })
    const isSearch = computed(() => store.nav.area === 'search')
    const locations = useDriveFolderNames(() => store.active && isSearch.value)
    watch(() => [store.active, isSearch.value, store.nav.cid] as const, () => {
      if (store.active && isSearch.value)
        locations.resolve(store.nav.cid)
    }, { immediate: true })
    const paginated = computed(() => store.mode === 'pagination')
    const path = computed(() => store.path)
    const icon = computed(() => {
      if (isSearch.value)
        return I.SEARCH
      if (store.query.tags)
        return I.TAG
      if (store.nav.area === 'star')
        return I.BOOKMARK
    })
    const avatar = useActressAvatar(() => !icon.value && store.nav.cid !== '0' ? path.value[path.value.length - 1]?.name : undefined)
    const parent = computed(() => {
      if (store.nav.area !== 'all' || store.query.tags || path.value[path.value.length - 1]?.cid !== store.nav.cid)
        return
      return path.value[path.value.length - 2]?.cid
    })
    const toast = useToast()
    const action = useDriveAction()
    async function reviewMove(files: Share.Entity.FilesItem[], destination?: string) {
      const uid = account.value
      if (!uid) {
        toast.error('请先确认当前账号')
        return false
      }
      const origin = store.nav.cid
      const commit = store.beginMove()
      const names = new Map(files.map(file => [getFilesItemId(file), file.n]))
      const session = new AbortController()
      const stop = watch([account, historySessionSignal], () => session.abort(), { flush: 'sync' })
      const sameAccount = () => !session.signal.aborted && uid === account.value
      const result = await action.reviewMove({
        signal: session.signal,
        current: () => sameAccount() && store.active && store.nav.cid === origin && viewType.value === 'gallery'
          && items.value.filter(file => names.get(getFilesItemId(file)) === file.n).length === names.size,
      }, origin, files, destination).finally(stop)
      if (!sameAccount() || !result?.items.length)
        return false
      await commit(result.items.map(item => ({ id: getFilesItemId(item), destination: result.pid })))
      return result.items.length === files.length
    }

    let leaveSelectMode: () => void = () => {}
    const deleteCurrentFolder = useDeleteCurrentFolder(store, account)
    const actions = useDrivePageActions(store, action, shortcuts, undefined, {
      deleteCurrentFolder,
      onConfirmed: () => leaveSelectMode(),
      ratingFocus,
      review: (files, destination) => ordinary.value && viewType.value === 'gallery' ? reviewMove(files, destination) : undefined,
    })
    const { menu: pathMenu, open: openPathMenu, close: closePathMenu } = usePathMenu({ active: () => store.active, route: () => store.route.fullPath })
    const pathActions = useDrivePageActions(store, action, shortcuts, {
      values: () => pathMenu.value?.status === 'ready' ? [pathMenu.value.item] : [],
      parent: () => pathMenu.value?.parent ?? '0',
      previous: () => pathMenu.value?.previous,
      afterRemove: cid => router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } }),
    })
    const pathMenuShow = computed({
      get: () => pathMenu.value !== undefined,
      set: (open) => {
        if (!open)
          closePathMenu()
      },
    })
    const pathMenuPosition = computed(() => pathMenu.value ?? { x: 0, y: 0 })
    const pathMenuGroups = computed<ActionMenuGroup[]>(() => pathMenu.value?.status === 'ready'
      ? pathActions.menuGroups
      : [[{
          id: 'path-status',
          label: pathMenu.value?.status === 'error' ? '读取失败，请重试' : '正在读取文件夹信息…',
          disabled: true,
          onSelect: () => {},
        }]])

    function handleClickPath(cid: string) {
      if (isSearch.value || history?.backToDirectory(cid))
        return
      router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } })
    }

    function handlePathContextmenu(item: Share.Entity.PathItem, event: MouseEvent) {
      const index = path.value.findIndex(path => path.cid === item.cid)
      if (index <= 0) {
        closePathMenu()
        return
      }
      event.preventDefault()
      const parent = path.value[index - 1]?.cid ?? item.pid
      void openPathMenu({
        cid: item.cid,
        parent,
        previous: path.value[index - 2]?.cid,
        x: event.clientX,
        y: event.clientY,
      })
    }

    const headerRef = shallowRef<HTMLElement>()
    const scrollRef = shallowRef<HTMLDivElement>()
    const contentRef = shallowRef<HTMLDivElement>()
    const keyboardHost = shallowRef<HTMLElement>()
    const keyboardHelp = useId()
    const listRef = shallowRef<FileListHandle>()
    const locatedId = computed(() => {
      const id = store.route.query.locate
      return store.nav.area === 'all' && typeof id === 'string' && /^\d+$/.test(id) ? id : undefined
    })
    const locatedKind = computed(() => store.route.query.locateKind === 'folder' ? 'folder' : 'file')
    const isLocated = (item: Share.Entity.FilesItem) => getFilesItemId(item) === locatedId.value
      && (item.fc === 0) === (locatedKind.value === 'folder')
    const libraryReturn = computed(() => {
      if (store.route.query.from !== 'library')
        return undefined
      const located = locatedId.value
      const item = located
        ? items.value.find(entry => entry.fc === 1 && entry.fid === located)
        : undefined
      const target = resolveLibraryReturnPath(router, store.route.query.return) ?? '/library'
      return { name: item?.n, target, located: Boolean(located) }
    })
    function backToLibrary() {
      const target = libraryReturn.value?.target
      if (!target)
        return
      if (libraryVisitHistory(router)?.backToSource(target))
        return
      if (router.options.history.state?.back === target)
        router.back()
      else
        void router.push(target).catch(() => {})
    }
    const headerHeight = useFixedHeaderHeight(headerRef, () => store.active)
    useRestoreDriveScroll({
      entry: () => props.entry,
      active: () => store.active,
      ready: () => !store.loading && !store.error && items.value.length > 0,
      scroll: () => scrollRef.value,
      disabled: () => Boolean(locatedId.value || props.entry?.anchor),
    })
    const scrollStyle = computed(() => headerHeight.value === undefined
      ? undefined
      : { '--drive-header-height': `${headerHeight.value}px` })

    const { preview } = useFilePreview({
      get listData() { return items.value },
      get active() { return store.active },
      createSource: item => store.createImagePreviewSource(item),
    })
    const subtitlePreview = useDriveSubtitlePreview({
      items: () => items.value,
      active: () => store.active,
    })
    const filtered = computed(() => Boolean(store.query.type || store.query.suffix || store.query.date || store.query.star) || store.tagIds.length > 0)
    const nfoPreview = useDriveNfoPreview({
      active: () => store.active,
      route: () => store.route.fullPath,
      items: () => items.value,
      complete: () => store.nav.area === 'all' && !filtered.value && !store.loading && items.value.length === store.total,
    })
    const drawerWide = useDrawerWide()
    type FilePreview
      = | { kind: 'nfo', state: NfoPreviewState }
        | { kind: 'subtitle', id: string, items: SubtitlePreviewItem[] }

    const previewShortcuts = usePreviewShortcuts()
    const activePreview = computed<FilePreview | undefined>(() => {
      const state = nfoPreview.state.value
      if (state)
        return { kind: 'nfo', state }
      const id = subtitlePreview.previewId.value
      return id ? { kind: 'subtitle', id, items: subtitlePreview.items.value } : undefined
    })
    const displayedPreview = shallowRef<FilePreview>()
    const previewPresenceToken = Symbol('drive-preview')
    watch([activePreview, () => store.active], ([preview, active]) => {
      if (preview || !active)
        displayedPreview.value = active ? preview : undefined
      setDrivePreviewPresence(previewPresenceToken, Boolean(active && preview))
    }, { flush: 'sync', immediate: true })
    onUnmounted(() => setDrivePreviewPresence(previewPresenceToken, false))

    function focusPreviewClose() {
      void nextTick(() => {
        document.querySelector<HTMLElement>('[data-app-drive-preview-drawer] .ui-drawer-header__close')?.focus({ preventScroll: true })
      })
    }

    function openNfoPreview(item: Share.Entity.FileItem) {
      const wasOpen = activePreview.value !== undefined
      if (nfoPreview.open(item)) {
        subtitlePreview.close(false)
        if (wasOpen)
          focusPreviewClose()
      }
    }

    function openSubtitlePreview(item: Share.Entity.FilesItem) {
      const switching = activePreview.value?.kind === 'nfo'
      if (subtitlePreview.open(item) && switching) {
        nfoPreview.close(false)
        focusPreviewClose()
      }
    }

    function closePreview() {
      const focused = Boolean(document.activeElement?.closest('[data-app-drive-preview-drawer]'))
      if (activePreview.value?.kind === 'nfo')
        nfoPreview.close(focused)
      else
        subtitlePreview.close(focused)
    }

    useEventListener(document, 'keydown', (event) => {
      const preview = activePreview.value
      const target = event.composedPath()[0]
      if (!store.active || !preview || modalActive.value || event.defaultPrevented || isUnresolvedShortcut(event)
        || (target instanceof Element && target.closest('[data-ui-popup], [data-subtitle-preview]'))
        || (isEditableElement(target) && event.key !== 'Escape')) {
        return
      }
      const closeAction = preview.kind === 'nfo' ? 'closeNfo' : 'closeSubtitle'
      if (!matchAction(event, previewShortcuts.mergedActionKeyBindings.value, { [closeAction]: true }))
        return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat)
        closePreview()
    })

    function openItem(item: Share.Entity.FilesItem, keyboard = false) {
      return openFilesItem(item, {
        router: {
          push: (to) => {
            void router.push(to).then((failure) => {
              if (keyboard && item.fc === 0 && !failure)
                requestDriveListFocus(router.currentRoute.value.fullPath)
            })
          },
        },
        alert: opts => modal.alert(opts),
        onOpenVideo: viewType.value === 'gallery' ? undefined : item => prepareVideoIntent(item, 'open'),
        onPreview: preview,
        onNfoPreview: openNfoPreview,
        onSubtitlePreview: openSubtitlePreview,
        onExtract: actions.extract,
      })
    }

    const {
      selectMode,
      allSelected,
      exitSelectMode,
      selectAll,
      contextmenuShow,
      contextmenuPosition,
      menuItem,
      itemProps,
    } = useFileSelection({
      get items() { return items.value },
      get selected() { return store.selection.checked },
      keyboard: false,
      set: store.selection.toggle,
      clear: store.selection.clear,
      batch: store.selection.batch,
      onActivate: openItem,
      onDragMove: handleDragMove,
      container: () => store.active ? contentRef.value : undefined,
      queryKeysInRect: rect => listRef.value?.queryKeysInRect(rect),
    })
    leaveSelectMode = exitSelectMode

    function ratingFocus() {
      if (viewType.value !== 'gallery' || !menuItem.value)
        return
      const id = getFilesItemId(menuItem.value)
      return () => {
        if (!store.active)
          return
        const index = items.value.findIndex(item => getFilesItemId(item) === id)
        const cell = contentRef.value?.querySelector<HTMLElement>(`[data-file-cell="${index}"]`)
        const trigger = cell?.querySelector<HTMLElement>('[data-gallery-control="more"], button[aria-label^="更多操作"]')
        const target = trigger ?? cell?.querySelector<HTMLElement>('[data-gallery-name]') ?? contentRef.value?.querySelector<HTMLElement>('[data-file-list-total]')
        target?.focus({ preventScroll: true })
      }
    }

    const blankMenu = shallowRef<{ x: number, y: number }>()
    const addMenuAnchor = shallowRef<HTMLElement>()
    const addMenuGroups: ActionMenuGroup[] = [[
      {
        id: 'upload',
        label: '上传文件',
        leading: actionIcon(I.FILE_UPLOAD),
        tone: 'primary',
        onSelect: openUpload,
      },
      {
        id: 'new-folder',
        label: '新建文件夹',
        leading: actionIcon(I.NEW_FOLDER),
        onSelect: actions.newFolder,
      },
    ]]
    const blankActions: ActionMenuGroup[] = [
      [{
        id: 'new-folder',
        label: '新建文件夹',
        leading: actionIcon(I.NEW_FOLDER),
        visible: () => !isSearch.value,
        onSelect: actions.newFolder,
      }],
      [{
        id: 'refresh',
        label: '刷新',
        leading: actionIcon(I.RESTART),
        onSelect: async () => { await store.refresh() },
      }],
      [{
        id: 'select-all',
        label: '全选',
        leading: actionIcon(I.SELECT_ALL),
        disabled: () => items.value.length === 0,
        onSelect: selectAll,
      }],
      [deleteCurrentFolder],
    ]

    function handleBlankContextmenu(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)
        || event.target.closest('[role="listitem"], button, a, input, textarea, select, [contenteditable], [role="menu"]')) {
        return
      }
      event.preventDefault()
      contextmenuShow.value = false
      closePathMenu()
      blankMenu.value = { x: event.clientX, y: event.clientY }
    }

    watch([contextmenuShow, pathMenuShow, () => store.route.fullPath], () => {
      blankMenu.value = undefined
      addMenuAnchor.value = undefined
    }, { flush: 'sync' })
    watch([compact, canUpload, moreOpen], ([isCompact, uploadable, isMoreOpen]) => {
      if (!isCompact || !uploadable || isMoreOpen)
        addMenuAnchor.value = undefined
    }, { flush: 'sync' })
    watch(() => store.active, (active) => {
      if (active)
        return
      contextmenuShow.value = false
      closePathMenu()
      blankMenu.value = undefined
      addMenuAnchor.value = undefined
      moreOpen.value = false
      layoutOpen.value = false
      clearTimeout(refresh)
    }, { flush: 'sync' })

    function handleDragMove(cid: string, originItems: Share.Entity.FilesItem[]) {
      return actions.dragMove(cid, originItems, exitSelectMode)
    }

    useSiderFileActions({
      move: handleDragMove,
      addTag: (tagId, files) => action.addTag(files, tagId),
    }, () => store.active)

    const favoriteSort = computed(() => store.nav.area === 'star' && !store.tagIds.length)
    const sorter = computed(() => ({
      asc: store.asc ?? 0,
      fc_mix: store.fc_mix ?? 0,
      order: store.order ?? (favoriteSort.value ? undefined : 'user_ptime'),
    }))
    const directoryStar = computed(() => store.nav.area === 'all' && store.query.star === '1')
    const filter = computed(() => getFileFilterPresentation({ type: store.query.type, favoriteOnly: directoryStar.value }))
    const starOptions = computed(() => ({
      showStar: store.nav.area === 'all',
      star: directoryStar.value,
      starDisabled: store.tagIds.length > 0,
      onStar: store.changeStar,
    }))
    const onlyStar = computed(() => directoryStar.value && !store.query.type && !store.query.suffix && !store.query.date && !store.tagIds.length)
    const conditions = computed(() => {
      const { option } = filter.value
      return ([
        { key: 'type', active: !!store.query.type, label: `类型：${option.name}`, text: option.name, icon: option.icon, command: '@type:' },
        { key: 'tags', active: store.tagIds.length > 0, label: `标签：${store.tagNames.join('、')}`, text: store.tagNames.join('、'), icon: I.TAG, command: '#' },
        { key: 'suffix', active: !!store.query.suffix, label: `扩展名：.${store.query.suffix}`, text: `.${store.query.suffix}`, icon: I.DOCUMENT, command: '@ext:' },
        { key: 'date', active: !!store.query.date, label: `创建日期：${store.query.date}`, text: `创建于 ${store.query.date}`, icon: I.SORT_CREATED, command: '@date:' },
        { key: 'star', active: store.query.star === '1', label: '收藏筛选', text: FAVORITE_ONLY_LABEL, icon: I.BOOKMARK_FILL, command: '@' },
      ] as const).filter(item => item.active)
    })
    const issue = computed(() => isSearch.value ? searchIssue({ ...store.query, star: store.query.star === '1' }) : '')
    const directory = computed(() => locations.folders.get(store.nav.cid)?.name ?? `目录 ${store.nav.cid}`)
    const scope = computed(() => store.nav.cid === '0' ? ALL_FILES_LABEL : `${directory.value}（含子目录）`)
    const summary = computed(() => {
      if (issue.value)
        return '换个条件试试'
      if (store.loading)
        return '正在搜索…'
      if (store.error)
        return '搜索未完成'
      if (store.refreshing)
        return '正在更新…'
      if (paginated.value && store.total > 0) {
        const start = (store.query.page - 1) * store.query.size + 1
        const end = Math.min(start + items.value.length - 1, store.total)
        return `${start.toLocaleString()}–${end.toLocaleString()} / 共 ${store.total.toLocaleString()} 项`
      }
      return `${store.total.toLocaleString()} 项结果`
    })

    function clearSearch(key?: Parameters<typeof store.clearFilters>[0]) {
      const defaults = searchFilters({}, store.nav.cid)
      const filters = key ? { ...searchFilters(store.route.query, store.nav.cid), [key]: defaults[key] } : defaults
      if (searchIssue({ ...filters, keyword: store.query.keyword, tags: filters.tags.join(',') })) {
        inlineSearch.open()
        inlineSearch.filters.value = filters
        return
      }
      void store.clearFilters(key)
    }
    const sort = computed(() => getSortOptions(favoriteSort.value).find(option => (
      option.order === sorter.value.order && option.asc === sorter.value.asc
    )) ?? SORT_OPTIONS[0]!)

    function renderLayout() {
      if (!available.value)
        return <FileViewType variant="ghost" value={basicView(store.viewType)} onUpdateValue={value => viewType.value = value} />
      return <DriveLayoutMenu active={store.active} value={viewType.value} onUpdateValue={value => viewType.value = value} onOpenChange={open => layoutOpen.value = open} />
    }

    function renderMore() {
      if (more.value === 'layout') {
        return (
          <FieldGroup>
            {DRIVE_VIEWS.map(option => (
              <ActionRow
                key={option.value}
                label={option.label}
                aria-pressed={option.value === viewType.value}
                onClick={() => {
                  viewType.value = option.value
                  moreOpen.value = false
                }}
              >
                {{
                  leading: actionIcon(option.icon),
                  trailing: () => option.value === viewType.value && <Icon name={I.CHECK} class="text-primary" />,
                }}
              </ActionRow>
            ))}
          </FieldGroup>
        )
      }
      if (more.value === 'tags') {
        return (
          <div class="drive-tag-filter -mx-5 -mt-4 pb-24">
            <TagFilterOptions
              value={tagDraft.value}
              actions={false}
              scrollable={false}
              onUpdateValue={ids => tagDraft.value = ids}
              onManage={() => {
                moreOpen.value = false
                router.push('/tags')
              }}
            />
          </div>
        )
      }

      if (more.value === 'sort') {
        return (
          <div class="-mx-5">
            <SortOptions
              favorites={favoriteSort.value}
              {...sorter.value}
              onSort={(order, asc, fc_mix) => {
                store.changeSort(order, asc, fc_mix)
                more.value = 'menu'
              }}
            />
          </div>
        )
      }

      if (more.value === 'filter') {
        return (
          <div class="-mx-5">
            <FilterOptions
              {...starOptions.value}
              value={store.query.type}
              onFilter={(value) => {
                store.changeType(value)
                more.value = 'menu'
              }}
            />
          </div>
        )
      }

      return (
        <section
          class="w-full space-y-3"
          role="group"
          aria-label="更多操作设置"
        >
          {isSearch.value && (
            <FieldGroup>
              <ActionRow
                label="排序"
                aria-label={`排序，当前${sort.value.name}`}
                onClick={() => more.value = 'sort'}
              >
                {{
                  leading: () => <Icon class="ui-text-muted text-lg" name={I.SORT} aria-hidden="true" />,
                  trailing: () => sort.value.name,
                }}
              </ActionRow>
            </FieldGroup>
          )}
          {!isSearch.value && (
            <>
              <FieldGroup>
                <ActionRow
                  label="标签筛选"
                  description={directoryStar.value ? '先关闭收藏筛选' : undefined}
                  disabled={directoryStar.value}
                  aria-label={directoryStar.value ? '标签筛选，先关闭收藏筛选' : `标签筛选，${store.tagIds.length > 0 ? `已选${store.tagIds.length}个` : '未选择'}`}
                  onClick={() => {
                    if (directoryStar.value)
                      return
                    tagDraft.value = [...store.tagIds]
                    more.value = 'tags'
                  }}
                >
                  {{
                    leading: () => <Icon class="ui-text-muted text-lg" name={I.TAG} aria-hidden="true" />,
                    trailing: () => store.tagIds.length > 0 ? `已选 ${store.tagIds.length} 个` : '未选择',
                  }}
                </ActionRow>
                <ActionRow
                  label="排序"
                  aria-label={`排序，当前${sort.value.name}`}
                  onClick={() => more.value = 'sort'}
                >
                  {{
                    leading: () => <Icon class="ui-text-muted text-lg" name={I.SORT} aria-hidden="true" />,
                    trailing: () => sort.value.name,
                  }}
                </ActionRow>
                <ActionRow
                  label="筛选"
                  aria-label={`筛选，当前${filter.value.summary}`}
                  onClick={() => more.value = 'filter'}
                >
                  {{
                    leading: () => (
                      <Icon
                        class={['text-lg', directoryStar.value ? 'text-primary' : 'ui-text-muted']}
                        name={filter.value.icon}
                        aria-hidden="true"
                      />
                    ),
                    trailing: () => filter.value.summary,
                  }}
                </ActionRow>
              </FieldGroup>

              <FieldGroup>
                {available.value
                  ? (
                      <ActionRow label="切换视图" onClick={() => more.value = 'layout'}>
                        {{ leading: actionIcon(currentView.value.icon), trailing: () => currentView.value.label }}
                      </ActionRow>
                    )
                  : (
                      <FieldRow label="布局" htmlFor={false}>
                        {{
                          default: () => (
                            <SegmentedControl<'list' | 'card', (typeof VIEW_TYPE_OPTIONS)[number]>
                              aria-label="布局"
                              class="shrink-0"
                              options={VIEW_TYPE_OPTIONS}
                              modelValue={basicView(store.viewType)}
                              onUpdate:modelValue={value => viewType.value = value}
                              v-slots={{
                                option: ({ option }) => (
                                  <span class="flex min-w-14 items-center justify-center gap-1.5">
                                    <Icon name={option.icon} aria-hidden="true" />
                                    {option.label}
                                  </span>
                                ),
                              }}
                            />
                          ),
                        }}
                      </FieldRow>
                    )}
              </FieldGroup>
            </>
          )}
          {compact.value && paginated.value && (
            <FilePageSizeField value={store.query.size} onChange={store.changeSize} />
          )}
        </section>
      )
    }

    function renderMoreDialog() {
      return (
        <Dialog
          open={moreOpen.value}
          label="更多操作"
          inset={false}
          size={isSearch.value ? 'md' : 'lg'}
          onUpdate:open={value => moreOpen.value = value}
          onClosed={() => more.value = 'menu'}
        >
          {{
            default: () => (
              <NavigationStack
                fill={!isSearch.value || more.value === 'tags'}
                immersive={!isSearch.value || more.value === 'tags'}
                edgeFade={more.value === 'tags' || undefined}
                class={isSearch.value && more.value !== 'tags' ? 'max-h-[calc(100dvh-1rem)] w-full' : 'h-[min(32rem,calc(100dvh-1rem))] w-full'}
                title={moreTitle.value}
                pageKey={more.value}
                depth={more.value === 'menu' ? 0 : 1}
                canGoBack={more.value !== 'menu'}
                backLabel="返回更多操作"
                closeLabel="关闭更多操作"
                onBack={() => more.value = 'menu'}
                onDismiss={() => moreOpen.value = false}
              >
                {renderMore()}
              </NavigationStack>
            ),
            ...(more.value === 'tags'
              ? {
                  actions: () => (
                    <>
                      <span class="text-base-content/50 w-full basis-full text-xs max-sm:[&~.ui-button]:basis-0">
                        {`已选 ${tagDraft.value.length} 个`}
                      </span>
                      <Button
                        data-cancel-tags=""
                        variant="ghost"
                        size="sm"
                        onClick={() => more.value = 'menu'}
                      >
                        取消
                      </Button>
                      <Button
                        data-apply-tags=""
                        color="primary"
                        variant="solid"
                        size="sm"
                        onClick={() => {
                          store.changeTags(tagDraft.value)
                          moreOpen.value = false
                        }}
                      >
                        应用筛选
                      </Button>
                    </>
                  ),
                }
              : {}),
          }}
        </Dialog>
      )
    }

    function renderMoreTarget() {
      return (
        <Button
          aria-label="更多操作"
          aria-expanded={moreOpen.value}
          aria-haspopup="dialog"
          variant="ghost"
          shape="circle"
          class={compact.value ? 'size-11' : 'size-10 pointer-coarse:size-11'}
          onClick={() => {
            more.value = 'menu'
            moreOpen.value = true
          }}
        >
          <Icon class="text-xl" name={I.MORE} />
        </Button>
      )
    }

    function renderSearchHeader() {
      return (
        <Header class="drive-header">
          <div class="flex w-full min-w-0 flex-col gap-2">
            <div class="drive-search-bar">
              <div class="drive-search-title flex min-w-0 items-center gap-2">
                {history?.canBack.value && (
                  <Button
                    aria-label="返回上一页"
                    variant="ghost"
                    shape="circle"
                    class="size-10 shrink-0"
                    onClick={() => history.back()}
                  >
                    <Icon name={I.LEFT} size="sm" aria-hidden="true" />
                  </Button>
                )}
                <h1 class="text-base font-medium whitespace-nowrap">搜索</h1>
              </div>
              <div class="drive-search-input min-w-0">
                <SearchPalette inline active={store.active} search={inlineSearch} />
              </div>
              <div class="drive-search-actions flex items-center justify-end gap-2">
                {selectMode.value
                  ? (
                      <div class="flex items-center gap-1">
                        <Button variant="soft" class="rounded-full text-sm whitespace-nowrap" aria-label="退出多选" onClick={exitSelectMode}>
                          <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                          {`已选 ${store.selection.count} 项`}
                        </Button>
                        <Button variant="ghost" shape="circle" aria-label={allSelected.value ? '取消全选' : '全选'} onClick={() => allSelected.value ? exitSelectMode() : selectAll()}>
                          <Icon name={I.SELECT_ALL} aria-hidden="true" />
                        </Button>
                      </div>
                    )
                  : (
                      <>
                        <div class="shrink-0">
                          {renderLayout()}
                        </div>
                        {renderMoreTarget()}
                      </>
                    )}
              </div>
            </div>
            <div class="drive-search-conditions flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" aria-label="搜索条件">
              <Button
                aria-label={conditions.value.length ? `筛选，已应用 ${conditions.value.length} 项` : '筛选'}
                variant="ghost"
                size="sm"
                class="min-h-11 shrink-0 gap-1.5 px-3 text-xs font-normal sm:min-h-8"
                onClick={() => editSearch('@')}
              >
                <Icon name={I.FILTER} size="xs" aria-hidden="true" />
                筛选
                {conditions.value.length > 0 && <span class="ui-text-muted tabular-nums">{conditions.value.length}</span>}
              </Button>
              <Button
                aria-label={`修改搜索范围：${scope.value}`}
                title={store.nav.cid === '0' ? scope.value : `${locations.folders.get(store.nav.cid)?.path ?? directory.value}（含子目录）`}
                variant="ghost"
                size="sm"
                class="min-h-11 min-w-0 shrink gap-1.5 px-2 text-xs font-normal sm:min-h-8"
                onClick={() => editSearch('@scope:')}
              >
                <FileIcon data={{ fc: 0 }} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                <span class="flex min-w-0 items-center">
                  {store.nav.cid === '0'
                    ? ALL_FILES_LABEL
                    : (
                        <>
                          <FileName name={directory.value} directory title={false} />
                          <span class="hidden shrink-0 @[880px]:inline">及子目录</span>
                        </>
                      )}
                </span>
                <Icon name={I.EXPAND} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
              </Button>
              {conditions.value.length > 0 && (
                <div role="group" aria-label="已应用筛选" class={[...scrollbar('xs'), 'drive-search-chips order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain whitespace-nowrap @[880px]:order-none @[880px]:w-auto @[880px]:flex-1']}>
                  {conditions.value.map(item => (
                    <span key={item.key} class="group/filter relative inline-flex shrink-0 py-1 pr-3 max-sm:pr-8 pointer-coarse:pr-8">
                      <Button
                        aria-label={`编辑${item.label}`}
                        title={item.label}
                        variant="ghost"
                        size="sm"
                        class="h-11 max-w-48 min-w-0 gap-1.5 px-2 text-xs font-normal sm:h-8"
                        onClick={() => editSearch(item.command)}
                      >
                        <Icon name={item.icon} size="xs" class={['shrink-0', item.key === 'star' ? 'text-primary' : 'ui-text-muted']} aria-hidden="true" />
                        <span class="truncate">{item.text}</span>
                      </Button>
                      <Tooltip content={`移除${item.label}`}>
                        <Button
                          aria-label={`移除${item.label}`}
                          variant="ghost"
                          size="xs"
                          shape="circle"
                          class="ui-text-muted pointer-events-none absolute top-0 right-0 size-5 min-h-5 opacity-0 shadow-none group-focus-within/filter:pointer-events-auto group-focus-within/filter:opacity-100 group-hover/filter:pointer-events-auto group-hover/filter:opacity-100 max-sm:size-11 pointer-coarse:pointer-events-auto pointer-coarse:size-11 pointer-coarse:opacity-100"
                          onClick={() => clearSearch(item.key)}
                        >
                          <span class="bg-base-200 absolute top-0 right-0 flex size-5 items-center justify-center rounded-full">
                            <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                          </span>
                        </Button>
                      </Tooltip>
                    </span>
                  ))}
                  <Button variant="ghost" size="sm" class="ui-text-muted min-h-11 shrink-0 gap-1.5 px-2 text-xs font-normal sm:min-h-8" onClick={() => clearSearch()}>
                    <Icon name={I.RESET} size="xs" aria-hidden="true" />
                    清除筛选
                  </Button>
                </div>
              )}
              <span role="status" aria-label="搜索状态" aria-live="polite" class="drive-search-status ui-text-muted ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
                {(store.loading || store.refreshing) && <Loading variant="spinner" size="xs" tone="neutral" announce={false} />}
                {summary.value}
              </span>
            </div>
          </div>
        </Header>
      )
    }

    function renderHeaderStart(dragging: boolean, showRefresh = false) {
      const refresh = showRefresh
        ? () => <LocationRefresh disabled={store.loading || store.refreshing} onRefresh={() => void store.refresh()} />
        : undefined
      return (
        icon.value === I.BOOKMARK
          ? (
              <LocationCapsule v-slots={{ actions: refresh }}>
                <div class="flex min-h-8 min-w-0 items-center gap-2 pr-1.5 pl-2 pointer-coarse:pr-0">
                  <Icon name={I.BOOKMARK} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
                  <h1 class="truncate text-sm font-medium">收藏</h1>
                </div>
              </LocationCapsule>
            )
          : (
              <FilePath
                capsule
                variant="ghost"
                path={path.value}
                icon={icon.value}
                avatar={avatar.value}
                parent={parent.value}
                showParent={parent.value !== undefined}
                flushRoot
                dragging={dragging}
                onDragMove={handleDragMove}
                onItemContextmenu={handlePathContextmenu}
                onNavigate={handleClickPath}
                v-slots={{ actions: refresh }}
              />
            )
      )
    }

    function renderUploadButton() {
      return (
        <Tooltip content="上传">
          <Button aria-label="上传" variant="ghost" shape="circle" class="app-compact:size-11 pointer-coarse:size-11" onClick={openUpload}>
            <Icon class="text-xl" name={I.UPLOAD_OUTLINE} />
          </Button>
        </Tooltip>
      )
    }

    function renderAddMenuButton() {
      return (
        <Button
          aria-label="添加"
          aria-haspopup="menu"
          aria-expanded={addMenuAnchor.value !== undefined}
          variant="ghost"
          shape="circle"
          class="app-compact:size-11 pointer-coarse:size-11"
          onClick={(event: MouseEvent) => {
            if (!(event.currentTarget instanceof HTMLElement))
              return
            addMenuAnchor.value = addMenuAnchor.value ? undefined : event.currentTarget
          }}
        >
          <Icon class="text-xl" name={I.PLUS} aria-hidden="true" />
        </Button>
      )
    }

    function renderHeader(dragging: boolean) {
      if (isSearch.value)
        return renderSearchHeader()
      const preserveFolderDropTargets = dragging
      if (selectMode.value && !preserveFolderDropTargets) {
        return (
          <SelectionHeader
            class="drive-header"
            align="end"
            count={store.selection.count}
            countLabel="项"
            exitLabel="退出多选"
            onExit={exitSelectMode}
            allSelected={allSelected.value}
            selectAllLabel="全选"
            onSelectAll={selectAll}
            v-slots={{
              start: () => (
                <>
                  {renderSiderHost()}
                  {renderHeaderStart(false)}
                </>
              ),
              end: available.value
                ? () => (
                    <>
                      {renderMoreTarget()}
                      {renderTaskHost()}
                    </>
                  )
                : undefined,
              exitIcon: () => <Icon name={I.CLOSE} size="xs" aria-hidden="true" />,
              selectAllIcon: () => <Icon name={I.SELECT_ALL} aria-hidden="true" />,
            }}
          />
        )
      }
      return (
        <Header class="drive-header">
          <HeaderStart>
            {renderSiderHost()}
            {renderHeaderStart(dragging, true)}
          </HeaderStart>
          <HeaderEnd class="ml-auto">
            {renderSearchButton()}
            {compact.value
              ? (
                  <>
                    {canUpload.value
                      ? renderAddMenuButton()
                      : <FileNewFolderButton variant="ghost" onClick={actions.newFolder} />}
                    {renderMoreTarget()}
                    {renderTaskHost()}
                  </>
                )
              : (
                  <>
                    {canUpload.value && renderUploadButton()}
                    <FileNewFolderButton variant="ghost" onClick={actions.newFolder} />
                    <div class="hidden @[480px]:inline-flex">
                      <TagFilterSelector disabledReason={directoryStar.value ? '先关闭收藏筛选' : ''} variant="ghost" value={store.tagIds} onApply={store.changeTags} onManage={() => router.push('/tags')} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileFilterSelector {...starOptions.value} variant="ghost" value={store.query.type} onFilter={store.changeType} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileSortSelector favorites={favoriteSort.value} {...sorter.value} variant="ghost" onSort={store.changeSort} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      {renderLayout()}
                    </div>
                    <div class="@[480px]:hidden">{renderMoreTarget()}</div>
                  </>
                )}
          </HeaderEnd>
        </Header>
      )
    }

    function renderFilters() {
      if (isSearch.value)
        return
      if (store.tagIds.length === 0 && !store.query.type && !directoryStar.value)
        return

      const { option } = filter.value
      return (
        <div
          class="not-app-compact:min-[480px]:hidden flex gap-2 overflow-x-auto px-(--main-content-gutter) pb-2 whitespace-nowrap"
          aria-label="已应用筛选"
        >
          {directoryStar.value && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full pl-3 text-sm font-medium">
              <Icon name={I.BOOKMARK_FILL} aria-hidden="true" />
              {FAVORITE_ONLY_LABEL}
              <button
                type="button"
                aria-label="清除收藏筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeStar(false)}
              >
                <Icon name={I.CLOSE} aria-hidden="true" />
              </button>
            </span>
          )}
          {store.tagIds.length > 0 && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center rounded-full">
              <ResponsivePanel title="标签筛选">
                {{
                  target: (trigger: ResponsivePanelTrigger) => (
                    <button
                      {...trigger}
                      type="button"
                      aria-label={`编辑标签筛选，已选${store.tagIds.length}个`}
                      class="flex h-8 items-center gap-1.5 rounded-l-full pl-3 text-sm font-medium"
                    >
                      <Icon name={I.TAG} />
                      {`标签 ${store.tagIds.length}`}
                    </button>
                  ),
                  default: ({ close }: ResponsivePanelActions) => (
                    <TagFilterOptions
                      value={store.tagIds}
                      onApply={(ids) => {
                        store.changeTags(ids)
                        close()
                      }}
                      onCancel={close}
                      onManage={() => {
                        close()
                        router.push('/tags')
                      }}
                    />
                  ),
                }}
              </ResponsivePanel>
              <button
                type="button"
                aria-label="清除标签筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeTags([])}
              >
                <Icon name={I.CLOSE} />
              </button>
            </span>
          )}

          {store.query.type && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center rounded-full">
              <ResponsivePanel title="筛选">
                {{
                  target: (trigger: ResponsivePanelTrigger) => (
                    <button
                      {...trigger}
                      type="button"
                      aria-label={`编辑文件类型筛选，当前${option.name}`}
                      class="flex h-8 items-center gap-1.5 rounded-l-full pl-3 text-sm font-medium"
                    >
                      <Icon name={option.icon} />
                      {option.name}
                    </button>
                  ),
                  default: ({ close }: ResponsivePanelActions) => (
                    <FilterOptions
                      {...starOptions.value}
                      value={store.query.type}
                      onFilter={(value) => {
                        store.changeType(value)
                        close()
                      }}
                    />
                  ),
                }}
              </ResponsivePanel>
              <button
                type="button"
                aria-label="清除文件类型筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeType('')}
              >
                <Icon name={I.CLOSE} />
              </button>
            </span>
          )}
        </div>
      )
    }

    function renderDirectoryError({ error }: { error: Error | string }) {
      const feedback = errorFeedback(error)
      return (
        <StatusFeedback
          status="error"
          layout="page"
          message="加载失败，请重试"
          retryLabel="重试"
          retryDisabled={store.loading || store.refreshing}
          retryLoading={store.loading || store.refreshing}
          onRetry={() => void store.refresh()}
          detailLabel="详情"
          onDetail={() => modal.alert({ title: '错误信息', content: feedback.message })}
        />
      )
    }

    function renderDirectoryEmptyActions() {
      if (filtered.value) {
        return <Button variant="soft" size="sm" class="pointer-coarse:min-h-11" onClick={() => onlyStar.value ? store.changeStar(false) : store.clearFilters()}>{onlyStar.value ? '清除收藏筛选' : '清除筛选'}</Button>
      }
      if (!canUpload.value)
        return
      return (
        <>
          <Button color="primary" size="sm" class="gap-1.5 pointer-coarse:min-h-11" onClick={openUpload}>
            <Icon name={I.FILE_UPLOAD} size="sm" aria-hidden="true" />
            上传文件
          </Button>
          <Button variant="soft" size="sm" class="pointer-coarse:min-h-11" onClick={actions.newFolder}>新建文件夹</Button>
        </>
      )
    }

    function renderSearchRecovery() {
      const feedback = store.error ? errorFeedback(store.error) : undefined
      return (
        <div class="drive-search-recovery flex flex-1 flex-col items-center justify-center gap-4 px-(--main-content-gutter) pt-6 pb-[max(4rem,env(safe-area-inset-bottom))] sm:pb-20">
          {store.error
            ? (
                <StatusFeedback
                  status={issue.value ? 'info' : 'error'}
                  layout={short.value ? 'compact' : 'page'}
                  message={issue.value || (store.error instanceof Error ? store.error.message : String(store.error))}
                  detailLabel={!issue.value ? feedback?.detailLabel : undefined}
                  detailText={!issue.value ? feedback?.detailText : undefined}
                >
                  {{
                    actions: () => (
                      <>
                        {!issue.value && <Button color="primary" size={short.value ? 'xs' : 'sm'} class={!short.value && 'pointer-coarse:min-h-11'} onClick={() => { void store.refresh() }}>重试搜索</Button>}
                        <Button variant="soft" size={short.value ? 'xs' : 'sm'} class={!short.value && 'pointer-coarse:min-h-11'} onClick={() => editSearch()}>修改搜索条件</Button>
                      </>
                    ),
                  }}
                </StatusFeedback>
              )
            : (
                <Empty
                  layout={short.value ? 'compact' : 'page'}
                  title="没有找到匹配的文件"
                  description={filtered.value ? '减少筛选条件，或换个关键词试试' : '换个关键词，或检查文件名是否正确'}
                >
                  {{
                    icon: () => <Icon name={I.SEARCH_EMPTY} size="custom" aria-hidden="true" />,
                    actions: () => (
                      <>
                        <Button variant="soft" size={short.value ? 'xs' : 'sm'} class={!short.value && 'pointer-coarse:min-h-11'} onClick={() => editSearch()}>修改搜索条件</Button>
                        {store.nav.cid !== '0' && (
                          <Button variant="ghost" size={short.value ? 'xs' : 'sm'} class={!short.value && 'pointer-coarse:min-h-11'} onClick={() => router.push({ name: 'drive', params: { area: 'search', cid: '0' }, query: { ...store.route.query, page: undefined } })}>搜索全部文件</Button>
                        )}
                      </>
                    ),
                  }}
                </Empty>
              )}
        </div>
      )
    }

    const filmOpen = ref(false)
    const keyboard = useDriveKeyboard({
      store,
      host: keyboardHost,
      list: listRef,
      blocked: () => Boolean(modalActive.value || contextmenuShow.value || pathMenuShow.value || blankMenu.value
        || addMenuAnchor.value || layoutOpen.value || moreOpen.value || search.show.value || inlineSearch.show.value || activePreview.value),
      open: item => void openItem(item, true),
      clear: exitSelectMode,
      selectAll,
      actions: (current, single) => ({
        searchAll: () => openKeyboardSearch(false),
        searchCurrent: () => openKeyboardSearch(true),
        locate: current && getFilesItemParent(current) && (store.nav.area !== 'all' || filtered.value)
          ? () => actions.openParent(current, true)
          : undefined,
        rename: single ? () => void actions.renameItem(single) : undefined,
        move: store.selection.count ? () => void actions.move() : undefined,
        tag: store.selection.count ? () => void actions.tag() : undefined,
        newFolder: canUpload.value ? () => void actions.newFolder() : undefined,
        info: single ? () => action.showItemInfo(single) : undefined,
      }),
    })
    const searchTooltip = computed(() => {
      const key = keyboard.tip('searchAll')
      return key ? `搜索全部文件（${key}）` : '搜索全部文件'
    })

    function renderSearchButton() {
      return (
        <Tooltip content={searchTooltip.value}>
          <Button aria-label="搜索" variant="ghost" shape="circle" class="app-compact:size-11 pointer-coarse:size-11" onClick={search.open}>
            <Icon class="text-xl" name={I.SEARCH} />
          </Button>
        </Tooltip>
      )
    }

    let inlineKeyboardSearch = false
    watch(inlineSearch.show, (open) => {
      if (!open && inlineKeyboardSearch) {
        inlineKeyboardSearch = false
        void keyboard.restoreAfterOverlay()
      }
    })

    function openKeyboardSearch(local: boolean) {
      if (isSearch.value) {
        inlineKeyboardSearch = true
        editSearch()
        inlineSearch.filters.value.cid = local ? store.nav.cid : '0'
      }
      else {
        search.open()
        search.filters.value.cid = local ? store.nav.cid : '0'
      }
    }

    let attempted: string | undefined
    let focusedLocation: string | undefined
    let previewedLocation: string | undefined
    watch(() => store.active && !store.loading && listRef.value && locatedId.value, async (id, _, cleanup) => {
      if (!id)
        return
      const request = new AbortController()
      cleanup(() => request.abort())
      await nextTick()
      if (request.signal.aborted || !store.active || store.loading || id !== locatedId.value)
        return
      if (store.error) {
        const { statusCode, message } = store.error
        if (locatedKind.value === 'file' && (statusCode === 404 || (!statusCode && /^该?(?:文件夹|目录)(?:不存在|已删除)$/.test(message))))
          await locateMovedFile(router, request.signal).catch(() => false)
        return
      }
      const location = `${locatedKind.value}:${id}`
      if (location !== attempted) {
        attempted = location
        try {
          if (!await store.locateFile(id, request.signal, locatedKind.value)) {
            if (!request.signal.aborted && locatedKind.value === 'file' && !store.moreError && await locateMovedFile(router, request.signal))
              return
            if (!request.signal.aborted)
              toast.info('已打开所在文件夹，未找到该文件')
            return
          }
        }
        catch {
          if (!request.signal.aborted)
            toast.info('暂时无法定位文件，请重新打开所在文件夹')
          return
        }
        await nextTick()
      }
      const index = items.value.findIndex(isLocated)
      if (index >= 0 && !request.signal.aborted) {
        const item = items.value[index]!
        listRef.value?.scrollToItem(index)
        if (store.route.query.focus === '1' && focusedLocation !== location) {
          focusedLocation = location
          keyboard.focusItem(item, false)
        }
        if (store.route.query.preview === '1' && previewedLocation !== location && canPreviewInDrive(item)) {
          previewedLocation = location
          void openItem(item)
        }
      }
    }, { immediate: true, flush: 'post' })
    const gallery = useGalleryDirectory(store, account, viewType, () => Boolean((modalActive.value && !filmOpen.value) || contextmenuShow.value
      || pathMenuShow.value || blankMenu.value || addMenuAnchor.value || layoutOpen.value || moreOpen.value
      || search.show.value || inlineSearch.show.value || activePreview.value), props.entry?.strips)
    const galleryRow = useGalleryRows(store, gallery, filmOpen)

    const entry = props.entry
    if (entry) {
      entry.strips = gallery.strips
      watch(() => store.active, (active) => {
        if (!active && available.value)
          entry.anchor = listRef.value?.captureAnchor()
      }, { flush: 'sync' })
      watch([() => store.active, () => store.loading, listRef], async ([active, loading, list], _, cleanup) => {
        const anchor = entry.anchor
        if (!active || loading || !list || !anchor || store.error)
          return
        entry.anchor = undefined
        if (locatedId.value || !available.value)
          return
        const abort = new AbortController()
        const { signal } = abort
        cleanup(() => abort.abort())
        for (const event of ['wheel', 'pointerdown', 'touchmove'])
          scrollRef.value?.addEventListener(event, () => abort.abort(), { passive: true, signal })
        while (!signal.aborted && store.hasMore && items.value.length < anchor.count && !items.value.some(item => getFilesItemId(item) === anchor.id)) {
          const count = items.value.length
          if (!await store.loadMore() || count === items.value.length)
            break
        }
        await nextTick()
        if (!signal.aborted)
          list.restoreAnchor(anchor)
        abort.abort()
      }, { flush: 'post' })
    }

    const paginationState = computed((previous: { key: string, total: number } | undefined) => {
      const { page: _page, size: _size, ...filters } = store.query
      const key = JSON.stringify([store.nav.area, store.nav.cid, store.mode, filters])
      return {
        key,
        total: store.loading && previous?.key === key ? previous.total : store.total,
      }
    })
    const bottomMode = computed(() => {
      if (selectMode.value && store.selection.count > 0)
        return 'actions'
      if (paginated.value && paginationState.value.total > (compact.value ? store.query.size : 0))
        return 'pagination'
      return null
    })

    function renderList(dragging: boolean) {
      const searchRecovery = isSearch.value && (store.error || (!store.loading && store.total === 0))
      const videoPreview = store.active && !user.isLoading && !store.loading && !dragging && !modalActive.value
        && !contextmenuShow.value && !pathMenuShow.value && !blankMenu.value && !addMenuAnchor.value && !moreOpen.value
        && !search.show.value && !inlineSearch.show.value && !activePreview.value
      return (
        <FileList
          ref={listRef}
          preserveAnchor={available.value}
          bottomBar={!!bottomMode.value}
          onViewport={gallery.onViewport}
          class={searchRecovery ? undefined : 'pb-20 not-data-[view-type=gallery]:pt-2 data-[view-type=card]:px-(--main-content-gutter)!'}
          active={store.active}
          getScrollElement={() => scrollRef.value}
          items={items.value}
          viewType={viewType.value}
          loading={store.loading}
          infinite={!paginated.value}
          hasMore={store.hasMore}
          loadingMore={store.loadingMore}
          loadMoreError={store.moreError}
          error={store.error ?? undefined}
          empty={!store.loading && store.total === 0}
          emptyTitle={onlyStar.value ? '当前目录没有收藏的文件' : filtered.value ? '没有符合条件的文件' : '暂无文件'}
          emptyDescription={store.nav.area === 'all' && !filtered.value && !compact.value ? '拖入文件上传' : undefined}
          onLoadMore={store.loadMore}
        >
          {{
            feedback: isSearch.value ? renderSearchRecovery : undefined,
            error: !isSearch.value ? renderDirectoryError : undefined,
            emptyAction: !isSearch.value ? renderDirectoryEmptyActions : undefined,
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                data-located={isLocated(item) || undefined}
                data-keyboard-current={(keyboard.focused.value && keyboard.activeItem.value === item) || undefined}
                class="drive-keyboard-item data-[located]:bg-primary/10 data-[located]:ring-primary data-[located]:ring-2 data-[located]:ring-inset data-[view-type=list]:px-(--main-content-gutter)"
                key={`${account.value}:${viewType.value}:${getFilesItemId(item)}`}
                index={index}
                setsize={items.value.length}
                viewType={viewType.value}
                imageIconFallback={ordinary.value}
                gallery={viewType.value === 'gallery' ? galleryRow(item) : undefined}
                selectMode={selectMode.value}
                videoPreview={videoPreview}
                videoPreviewScope={viewType.value === 'gallery' ? gallery.version.value : store.route.fullPath}
                keyword={store.isSearch || store.query.tags ? store.query.keyword : ''}
                search={isSearch.value}
                location={locations.folders.get(getFilesItemParent(item))}
                onVisible={() => locations.resolve(getFilesItemParent(item))}
                {...itemProps(item, dragging)}
                onPreview={() => preview(item)}
                onNfoPreview={openNfoPreview}
                onSubtitlePreview={openSubtitlePreview}
                onExtract={actions.extract}
                transcoding={isActivelyTranscoding(item)}
                onAccelerate={target => void action.accelerateItem(target)}
              />
            ),
            overlay: () => (
              <ActionMenu
                aria-label="文件操作"
                groups={actions.menuGroups}
                open={contextmenuShow.value}
                position={contextmenuPosition.value}
                onUpdate:open={open => contextmenuShow.value = open}
              />
            ),
          }}
        </FileList>
      )
    }

    function renderBottom(dragging: boolean) {
      return (
        <div
          class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-[var(--drive-bottom-gap)] left-(--sider-width) flex items-center justify-center"
          data-app-drive-bottom={bottomMode.value ?? undefined}
        >
          <FloatingDock contentKey={bottomMode.value} animateContent={!dragging}>
            {bottomMode.value === 'actions'
              ? (
                  <ActionBar
                    groups={actions.groups}
                    overflowIds={compact.value ? COMPACT_ACTION_OVERFLOW : undefined}
                    variant="solid"
                    class="max-w-[var(--drive-dock-width)]!"
                  />
                )
              : (
                  <Pagination
                    class="max-w-[var(--drive-dock-width)]"
                    currentPage={store.query.page}
                    currentPageSize={store.query.size}
                    total={paginationState.value.total}
                    labels={PAGINATION_LABELS}
                    pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
                    onCurrentPageChange={store.changePage}
                    onCurrentPageSizeChange={store.changeSize}
                  />
                )}
          </FloatingDock>
        </div>
      )
    }

    watch(() => store.nav.cid, () => {
      closePathMenu()
      exitSelectMode()
    })

    return () => (
      <DndMonitor onChange={(value: boolean) => gallery.dragging.value = value}>
        {{ default: ({ active }: { active: boolean }) => (
          <Main class="drive-page drive-page--split relative flex h-full flex-col" data-app-drive-preview={activePreview.value?.kind}>
            <UploadDropzone
              class="relative flex min-h-0 flex-1 flex-col"
              prompt={dropOverlay.value.prompt}
              detail={dropOverlay.value.detail}
              path={dropOverlay.value.path}
              onFiles={dropFiles}
            >
              <div ref={headerRef} class="drive-page__header" data-mobile-gallery={mobileGallery.value || undefined}>
                {libraryReturn.value && (
                  <div class="drive-library-return" data-app-drive-library-return="">
                    <span class="drive-library-return__text">
                      <Icon name={I.MEDIA_LIBRARY} size="sm" aria-hidden="true" />
                      {libraryReturn.value.located ? '已从影库定位' : '从影库打开'}
                      {libraryReturn.value.name ? `：${libraryReturn.value.name}` : ''}
                    </span>
                    <button
                      type="button"
                      class="drive-library-return__btn"
                      data-action="back-to-library"
                      onClick={backToLibrary}
                    >
                      <Icon name={I.BACK_DIR_ARROW} size="sm" aria-hidden="true" />
                      返回影库
                    </button>
                  </div>
                )}
                {renderHeader(store.active && active)}
              </div>
              <div
                ref={scrollRef}
                data-app-drive-scroll=""
                data-drive-gallery={viewType.value === 'gallery' || undefined}
                data-bottom-bar={bottomMode.value ?? undefined}
                class="drive-page__scroll flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain"
                style={scrollStyle.value}
              >
                <div ref={contentRef} class="drive-page__body relative flex shrink-0 grow flex-col">
                  {renderFilters()}
                  <section
                    ref={keyboardHost}
                    tabindex={store.active ? 0 : -1}
                    class="drive-keyboard-list flex flex-1 flex-col"
                    aria-label="文件内容"
                    aria-describedby={keyboardHelp}
                    aria-busy={store.loading || store.refreshing}
                    onFocus={keyboard.focus}
                    onBlur={keyboard.blur}
                    onKeydown={keyboard.keydown}
                    onPointerdown={keyboard.pointerdown}
                    onContextmenu={handleBlankContextmenu}
                  >
                    <p id={keyboardHelp} class="sr-only">
                      方向键移动焦点，空格勾选，Enter 打开。
                      {keyboard.tip('searchAll') && `按 ${keyboard.tip('searchAll')} 搜索全部文件。`}
                    </p>
                    {keyboard.focused.value && <p class="sr-only" role="status">{keyboard.activeItem.value?.n}</p>}
                    {renderList(store.active && active)}
                  </section>
                </div>
              </div>
              {store.active && renderMoreDialog()}
              {store.active && pathMenuShow.value && (
                <ActionMenu
                  aria-label="文件操作"
                  groups={pathMenuGroups.value}
                  open={pathMenuShow.value}
                  position={pathMenuPosition.value}
                  onUpdate:open={open => pathMenuShow.value = open}
                />
              )}
              {store.active && blankMenu.value !== undefined && (
                <ActionMenu
                  aria-label="目录操作"
                  groups={blankActions}
                  open={blankMenu.value !== undefined}
                  position={blankMenu.value}
                  onUpdate:open={(open) => {
                    if (!open)
                      blankMenu.value = undefined
                  }}
                />
              )}
              <ActionMenu
                aria-label="添加操作"
                anchor={addMenuAnchor.value}
                placement="bottom-end"
                groups={addMenuGroups}
                open={addMenuAnchor.value !== undefined}
                onUpdate:open={(open) => {
                  if (!open)
                    addMenuAnchor.value = undefined
                }}
              />
              {renderBottom(store.active && active)}
            </UploadDropzone>
            {store.active && (
              <Teleport to="body">
                <Drawer
                  open={Boolean(activePreview.value)}
                  modal={false}
                  closeOnEscape={false}
                  label={displayedPreview.value?.kind === 'nfo' ? 'NFO 预览' : '字幕预览'}
                  placement={drawerWide.value ? 'end' : 'bottom'}
                  class="drive-file-preview"
                  data-app-drive-preview-drawer=""
                  data-app-subtitle-preview={displayedPreview.value?.kind === 'subtitle' ? '' : undefined}
                  onUpdate:open={open => !open && closePreview()}
                  onClosed={() => {
                    if (!activePreview.value)
                      displayedPreview.value = undefined
                  }}
                >
                  {displayedPreview.value?.kind === 'nfo' && (
                    <NfoPreview
                      key={displayedPreview.value.state.item.fid}
                      state={displayedPreview.value.state}
                      onClose={() => nfoPreview.close()}
                      onRetry={nfoPreview.retry}
                    />
                  )}
                  {displayedPreview.value?.kind === 'subtitle' && (
                    <SubtitlePreview
                      shortcutBindings={previewShortcuts.mergedActionKeyBindings.value}
                      decodeSubtitleText={decodeSubtitleText}
                      subtitleSourceLabel={subtitleSourceLabel}
                      items={displayedPreview.value.items}
                      previewId={displayedPreview.value.id}
                      load={subtitlePreview.load}
                      onClose={() => subtitlePreview.close()}
                    />
                  )}
                </Drawer>
              </Teleport>
            )}
          </Main>
        ) }}
      </DndMonitor>
    )
  },
})

export default Drive
