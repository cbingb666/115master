import type { Share } from '@115master/drive115'
import type { InputHandle, PanelScrollAreaHandle } from '@115master/ui'
import type {
  FilmRow,
  FolderRow,
  SearchFileKind,
  SearchRow,
  SearchTagInput,
} from './searchModel'
import type { IconValue } from '@/icons'
import type { LocalSearchSnapshot } from '@/mediaLibrary/localSearch'
import { Button, Dialog, Input, PanelFooter, PanelScrollArea } from '@115master/ui'
import { format } from '@115master/utils'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, Fragment, inject, nextTick, onScopeDispose, ref, shallowRef, useId, watch } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import { ALL_FILES_LABEL } from '@/constants'
import { fetchDriveListPage } from '@/hooks/useDriveList/query'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useSearchPreferences } from '@/hooks/useSearchPreferences'
import { I, Icon } from '@/icons'
import { emptyLocalSearchSnapshot, useMediaLibraryStore } from '@/mediaLibrary'
import { classifyDrive115Error } from '@/mediaLibrary/driveAdapter'
import { folderParentsFor } from '@/mediaLibrary/folderHierarchy'
import { useTagStore } from '@/store/tagList'
import { encodeTagIds } from '@/utils/tagFilter'
import { currentFolderScope } from './scopeContext'
import { useSearchFolderMeta } from './searchMeta'
import {
  buildSearchResults,
  fileDisplayPath,
  scopeCandidateParentIds,
  splitFileNameForDisplay,
  splitHighlight,
} from './searchModel'
import { createSearchRequestGate } from './searchRequestGate'
import './GlobalSearchOverlay.css'

export const GLOBAL_SEARCH_DEBOUNCE_MS = 250
const REMOTE_PAGE_SIZE = 100

type ScopeMode = 'all' | 'current'
type OverlayRow = SearchRow | HistoryRow | RecoveryScopeRow | RetryRow

interface HistoryRow {
  type: 'history'
  key: string
  query: string
}

interface RecoveryScopeRow {
  type: 'recovery-scope'
  key: 'recovery-scope'
  query: string
  folderName: string
}

interface RetryRow {
  type: 'retry'
  key: 'retry'
  hasLocal: boolean
}

interface RemoteFailure {
  kind: 'rate_limited' | 'network'
  message: string
  retryAfterMs?: number
}

interface DisplayGroup {
  key: string
  kind: string
  label?: string
  count?: number
  rows: OverlayRow[]
}

interface MetaPart {
  text: string
  class?: string
}

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

function detectModLabel(): string {
  if (typeof navigator === 'undefined')
    return 'Ctrl'
  const platform = navigator.platform || navigator.userAgent || ''
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘' : 'Ctrl'
}

function fileVisual(kind: SearchFileKind): { icon: IconValue, variant: string } {
  switch (kind) {
    case 'video':
      return { icon: I.FILE_VIDEO, variant: 'video' }
    case 'subtitle':
      return { icon: I.DOCUMENT, variant: 'sub' }
    case 'nfo':
      return { icon: I.DOCUMENT, variant: 'doc' }
    case 'archive':
      return { icon: I.FILE_ARCHIVE, variant: 'archive' }
    case 'image':
      return { icon: I.FILE_IMAGE, variant: 'image' }
    case 'audio':
      return { icon: I.FILE_AUDIO, variant: 'audio' }
    default:
      return { icon: I.DOCUMENT, variant: 'doc' }
  }
}

export default defineComponent({
  name: 'GlobalSearchOverlay',
  setup() {
    const id = useId()
    const router = inject(routerKey, applicationRouter)
    const search = useGlobalSearch(router)
    const preferences = useSearchPreferences()
    const mediaLibrary = useMediaLibraryStore()
    const tags = useTagStore()
    const modLabel = detectModLabel()

    const input = shallowRef<InputHandle>()
    const list = shallowRef<PanelScrollAreaHandle>()
    const query = ref('')
    const scopeMode = ref<ScopeMode>('all')
    const composing = ref(false)
    const selectedKey = ref<string>()
    const localSnapshot = shallowRef<LocalSearchSnapshot>(emptyLocalSearchSnapshot())
    const remoteItems = shallowRef<Share.Entity.FilesItem[]>([])
    const remoteTotal = ref(0)
    const remotePhase = ref<'idle' | 'loading' | 'done' | 'error'>('idle')
    const remoteFailure = ref<RemoteFailure>()
    const folderMetaRetryToken = ref(0)
    const requestGate = createSearchRequestGate()
    const mediaSourceId = computed(() => {
      void mediaLibrary.snapshot
      void mediaLibrary.recordRevision
      return mediaLibrary.getCurrentSourceId?.() ?? ''
    })
    const searchSourceId = computed(() => {
      const localId = localSnapshot.value.sourceId
      const storeId = mediaSourceId.value
      if (!localId)
        return storeId
      return storeId && storeId !== localId ? storeId : localId
    })
    const folderParents = computed(() => folderParentsFor(searchSourceId.value))
    const folderMeta = useSearchFolderMeta({
      active: () => search.show.value,
      gate: requestGate,
      sourceId: () => searchSourceId.value,
    })

    let pendingScope: ScopeMode = 'all'
    let remoteTimer: ReturnType<typeof setTimeout> | undefined
    let remoteController: AbortController | undefined
    let remoteGeneration = 0
    let localRequest = 0
    let tagsRequested = false
    let selectionPinned = false

    const scope = computed(() => {
      const folder = currentFolderScope.value
      return scopeMode.value === 'current' && folder
        ? { mode: 'current' as const, folder }
        : { mode: 'all' as const }
    })

    const scopeLabel = computed(() => {
      const folder = currentFolderScope.value
      return scopeMode.value === 'current' && folder ? `当前：${folder.name}` : ALL_FILES_LABEL
    })

    const historyItems = computed(() => {
      const limit = Math.max(0, Math.min(5, preferences.limit.value))
      if (limit <= 0)
        return []
      return preferences.history.value.slice(0, limit)
    })

    const tagInputs = computed<SearchTagInput[]>(() => tags.tags.map(tag => ({
      id: tag.id,
      name: tag.name,
      ...(tag.count !== undefined ? { count: tag.count } : {}),
    })))

    const results = computed(() => buildSearchResults({
      query: query.value,
      scope: scope.value,
      local: localSnapshot.value,
      folderParents: folderParents.value,
      remoteItems: remoteItems.value,
      remoteTotal: remoteTotal.value,
      remotePhase: remotePhase.value,
      tags: tagInputs.value,
    }))

    const displayGroups = computed<DisplayGroup[]>(() => {
      const q = query.value.trim()
      if (!q) {
        const historyRows: OverlayRow[] = historyItems.value.map(item => ({
          type: 'history',
          key: `history:${item}`,
          query: item,
        }))
        return historyRows.length ? [{ key: 'history', kind: 'history', label: '最近搜索', rows: historyRows }] : []
      }
      const groups: DisplayGroup[] = results.value.groups.map(group => ({
        key: group.kind,
        kind: group.kind,
        ...(group.label ? { label: group.label } : {}),
        ...(group.count !== undefined ? { count: group.count } : {}),
        rows: [...group.rows],
      }))
      const folder = currentFolderScope.value
      if (results.value.total === 0 && remotePhase.value === 'done' && scope.value.mode === 'current' && folder) {
        groups.push({
          key: 'recovery',
          kind: 'recovery',
          rows: [{ type: 'recovery-scope', key: 'recovery-scope', query: q, folderName: folder.name }],
        })
      }
      if (remotePhase.value === 'error') {
        groups.push({
          key: 'retry',
          kind: 'retry',
          rows: [{ type: 'retry', key: 'retry', hasLocal: results.value.total > 0 }],
        })
      }
      return groups
    })

    const rows = computed<OverlayRow[]>(() => displayGroups.value.flatMap(group => group.rows))
    const rowIndexByKey = computed(() => new Map(rows.value.map((row, index) => [row.key, index])))
    const selectedIndex = computed(() => rows.value.findIndex(row => row.key === selectedKey.value))
    const selectedRow = computed<OverlayRow | undefined>(() => selectedIndex.value >= 0 ? rows.value[selectedIndex.value] : undefined)

    function ensureSelection(forceFirst = false) {
      if (forceFirst)
        selectionPinned = false
      const listRows = rows.value
      if (!listRows.length) {
        selectedKey.value = undefined
        return
      }
      const first = listRows[0]!
      if (!selectionPinned) {
        if (selectedKey.value !== first.key)
          selectedKey.value = first.key
        return
      }
      if (!selectedKey.value || !listRows.some(row => row.key === selectedKey.value)) {
        selectionPinned = false
        selectedKey.value = first.key
      }
    }

    const scopeSelectionSignature = computed(() =>
      scope.value.mode === 'current' ? `current:${scope.value.folder.cid}` : 'all',
    )

    watch([
      () => rows.value.map(row => row.key).join('\u0000'),
      scopeSelectionSignature,
      selectedKey,
    ], () => {
      ensureSelection()
    }, { flush: 'sync' })

    function focusInput() {
      void nextTick(() => input.value?.focus())
    }

    function scrollSelectedIntoView() {
      void nextTick(() => {
        const element = list.value?.element?.querySelector<HTMLElement>('[aria-selected="true"]')
        element?.scrollIntoView?.({ block: 'nearest' })
      })
    }

    watch(selectedKey, scrollSelectedIntoView)

    function moveSelection(delta: number) {
      const listRows = rows.value
      if (!listRows.length)
        return
      let index = selectedIndex.value
      index = index < 0
        ? (delta > 0 ? 0 : listRows.length - 1)
        : (index + delta + listRows.length) % listRows.length
      selectionPinned = true
      selectedKey.value = listRows[index]!.key
      scrollSelectedIntoView()
    }

    function cancelRemote() {
      if (remoteTimer !== undefined) {
        clearTimeout(remoteTimer)
        remoteTimer = undefined
      }
      remoteGeneration++
      remoteController?.abort()
      remoteController = undefined
    }

    async function executeRemote(generation: number) {
      const keyword = query.value.trim()
      if (!keyword || !search.show.value)
        return
      const controller = new AbortController()
      remoteController?.abort()
      remoteController = controller
      const folder = currentFolderScope.value
      const cid = scopeMode.value === 'current' && folder ? folder.cid : '0'
      try {
        const page = await requestGate.run(controller.signal, () => fetchDriveListPage({
          area: 'all',
          cid,
          page: 1,
          size: REMOTE_PAGE_SIZE,
          search: true,
          keyword,
          suffix: '',
          type: '',
          fc: '',
          nf: '',
          tags: '',
          date: '',
          star: '',
          order: '',
          asc: 0,
          fcMix: 0,
        }, controller.signal))
        if (generation !== remoteGeneration || controller.signal.aborted || !search.show.value)
          return
        remoteItems.value = page.items
        remoteTotal.value = page.total
        remoteFailure.value = undefined
        remotePhase.value = 'done'
      }
      catch (error) {
        if (generation !== remoteGeneration || controller.signal.aborted || !search.show.value)
          return
        if (error instanceof DOMException && error.name === 'AbortError')
          return
        const classified = classifyDrive115Error(error)
        remoteFailure.value = classified.rateLimited
          ? {
              kind: 'rate_limited',
              message: '请求过于频繁，请稍后再试',
              ...(classified.retryAfterMs !== undefined ? { retryAfterMs: classified.retryAfterMs } : {}),
            }
          : { kind: 'network', message: '网盘搜索没有响应' }
        remotePhase.value = 'error'
      }
      finally {
        if (remoteController === controller)
          remoteController = undefined
      }
    }

    function scheduleRemote(options: { immediate?: boolean } = {}) {
      const keyword = query.value.trim()
      cancelRemote()
      remoteItems.value = []
      remoteTotal.value = 0
      remoteFailure.value = undefined
      if (!keyword) {
        remotePhase.value = 'idle'
        return
      }
      remotePhase.value = 'loading'
      const generation = remoteGeneration
      const run = () => {
        remoteTimer = undefined
        if (generation !== remoteGeneration || !search.show.value || !query.value.trim())
          return
        void executeRemote(generation)
      }
      if (options.immediate)
        run()
      else
        remoteTimer = setTimeout(run, GLOBAL_SEARCH_DEBOUNCE_MS)
    }

    function refreshLocal() {
      const request = ++localRequest
      void mediaLibrary.loadLocalSearchSnapshot().then((snapshot) => {
        if (request !== localRequest)
          return
        localSnapshot.value = snapshot
      }).catch(() => {
        if (request === localRequest)
          localSnapshot.value = emptyLocalSearchSnapshot()
      })
    }

    function ensureTagsLoaded() {
      if (tagsRequested || tags.tags.length > 0 || tags.loading || tags.error)
        return
      tagsRequested = true
      void tags.load()
    }

    function rememberQuery(term = query.value) {
      const value = term.trim()
      if (!value)
        return
      const limit = Math.max(0, preferences.limit.value)
      if (limit <= 0)
        return
      const next = [value, ...preferences.history.value.filter(item => item !== value)].slice(0, limit)
      preferences.history.value = next
    }

    function clearQuery() {
      query.value = ''
      selectionPinned = false
      selectedKey.value = undefined
      cancelRemote()
      remoteItems.value = []
      remoteTotal.value = 0
      remoteFailure.value = undefined
      remotePhase.value = 'idle'
      ensureSelection(true)
    }

    function setQuery(value: string) {
      if (query.value === value)
        return
      query.value = value
      selectionPinned = false
      selectedKey.value = undefined
      if (!value.trim()) {
        clearQuery()
        return
      }
      scheduleRemote()
      ensureSelection(true)
    }

    function toggleScope() {
      if (!currentFolderScope.value)
        return
      scopeMode.value = scopeMode.value === 'all' ? 'current' : 'all'
      selectionPinned = false
      selectedKey.value = undefined
      if (query.value.trim())
        scheduleRemote({ immediate: true })
      ensureSelection(true)
      focusInput()
    }

    function recoverScope() {
      if (scopeMode.value !== 'current')
        return
      scopeMode.value = 'all'
      selectionPinned = false
      selectedKey.value = undefined
      scheduleRemote({ immediate: true })
      ensureSelection(true)
      focusInput()
    }

    function retryRemote() {
      if (!query.value.trim())
        return
      folderMetaRetryToken.value += 1
      scheduleRemote({ immediate: true })
      focusInput()
    }

    function pickHistory(row: HistoryRow) {
      query.value = row.query
      rememberQuery(row.query)
      selectionPinned = false
      selectedKey.value = undefined
      scheduleRemote({ immediate: true })
      void nextTick(() => {
        ensureSelection(true)
        focusInput()
      })
    }

    function leave(action: () => void) {
      search.close()
      action()
    }

    function openViewAll() {
      const keyword = query.value.trim()
      if (!keyword || !results.value.canViewAll)
        return
      const cid = scope.value.mode === 'current' ? scope.value.folder.cid : '0'
      rememberQuery(keyword)
      leave(() => {
        void router.push({ path: `/drive/search/${cid}`, query: { keyword, page: '1' } })
      })
    }

    function playFilm(row: FilmRow) {
      const version = row.result.defaultVersion
      if (version?.pickCode) {
        rememberQuery()
        leave(() => {
          void router.push(`/video/${version.pickCode}`)
        })
        return
      }
      openViewAll()
    }

    function locateFilm(row: FilmRow) {
      const version = row.result.defaultVersion
      if (!version?.fid)
        return
      const parentId = version.parentId || '0'
      rememberQuery()
      leave(() => {
        void router.push({ path: `/drive/${parentId}`, query: { locate: version.fid } })
      })
    }

    function enterFolder(row: FolderRow) {
      const cid = row.result.cid
      rememberQuery()
      leave(() => {
        void router.push(`/drive/${cid}`)
      })
    }

    function locateFolder(row: FolderRow) {
      rememberQuery()
      const parentId = row.result.parentId || '0'
      leave(() => {
        void router.push(`/drive/${parentId}`)
      })
    }

    function locateFile(row: Extract<SearchRow, { type: 'file' }>) {
      const file = row.result
      if (!file.fid)
        return
      const parentId = file.parentId || '0'
      rememberQuery()
      leave(() => {
        void router.push({ path: `/drive/${parentId}`, query: { locate: file.fid! } })
      })
    }

    function openFile(row: Extract<SearchRow, { type: 'file' }>) {
      const file = row.result
      if (file.kind === 'video' && file.pickCode) {
        rememberQuery()
        leave(() => {
          void router.push(`/video/${file.pickCode}`)
        })
        return
      }
      locateFile(row)
    }

    function openTag(row: Extract<SearchRow, { type: 'tag' }>) {
      rememberQuery()
      leave(() => {
        void router.push({
          path: '/drive/search/0',
          query: { tags: encodeTagIds([row.result.id]), page: '1' },
        })
      })
    }

    function activateRow(row: OverlayRow, options: { shift?: boolean } = {}) {
      switch (row.type) {
        case 'history':
          pickHistory(row)
          return
        case 'recovery-scope':
          recoverScope()
          return
        case 'retry':
          retryRemote()
          return
        case 'film':
          if (options.shift)
            locateFilm(row)
          else
            playFilm(row)
          return
        case 'folder':
          if (options.shift)
            locateFolder(row)
          else
            enterFolder(row)
          return
        case 'file':
          if (options.shift)
            locateFile(row)
          else
            openFile(row)
          return
        case 'tag':
          openTag(row)
          return
        case 'more-files':
        case 'view-all':
          openViewAll()
      }
    }

    function onDialogKeydown(event: KeyboardEvent) {
      if (composing.value || event.isComposing || event.keyCode === 229)
        return
      if (!search.show.value)
        return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (query.value) {
          clearQuery()
          focusInput()
        }
        else {
          search.close()
        }
        return
      }
      if (event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (!currentFolderScope.value)
          return
        event.preventDefault()
        toggleScope()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        moveSelection(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      if (event.key === 'Enter') {
        const target = event.target
        const fromButton = target instanceof HTMLElement && !!target.closest('button')
        if (fromButton && !event.metaKey && !event.ctrlKey && !event.shiftKey)
          return
        event.preventDefault()
        if (event.metaKey || event.ctrlKey) {
          if (results.value.canViewAll)
            openViewAll()
          return
        }
        const row = selectedRow.value
        if (row)
          activateRow(row, { shift: event.shiftKey })
      }
    }

    function onGlobalKeydown(event: KeyboardEvent) {
      if (event.defaultPrevented || composing.value || event.isComposing || event.keyCode === 229)
        return
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k')
        return
      const target = event.target
      if (isEditable(target) && !search.show.value && target !== input.value?.element)
        return
      if (isEditable(target) && search.show.value && target !== input.value?.element)
        return
      event.preventDefault()
      if (search.show.value) {
        search.close()
        return
      }
      pendingScope = event.shiftKey && currentFolderScope.value ? 'current' : 'all'
      search.open()
    }

    useEventListener(window, 'keydown', onGlobalKeydown)

    watch(() => search.show.value, (open) => {
      if (open) {
        const nextScope = pendingScope
        pendingScope = 'all'
        composing.value = false
        selectionPinned = false
        query.value = ''
        selectedKey.value = undefined
        remoteItems.value = []
        remoteTotal.value = 0
        remoteFailure.value = undefined
        cancelRemote()
        remotePhase.value = 'idle'
        scopeMode.value = nextScope === 'current' && currentFolderScope.value ? 'current' : 'all'
        refreshLocal()
        ensureTagsLoaded()
        void nextTick(() => {
          ensureSelection(true)
          focusInput()
        })
      }
      else {
        cancelRemote()
        selectionPinned = false
        query.value = ''
        selectedKey.value = undefined
        remoteItems.value = []
        remoteTotal.value = 0
        remoteFailure.value = undefined
        remotePhase.value = 'idle'
        composing.value = false
      }
    }, { flush: 'sync' })

    const localStoreKey = computed(() => {
      const snapshot = mediaLibrary.snapshot
      return [
        mediaSourceId.value,
        mediaLibrary.recordRevision,
        snapshot.enabled,
        snapshot.indexPhase,
        snapshot.counts.totalFiles,
        snapshot.counts.presentFiles,
        snapshot.counts.matched,
        snapshot.counts.unmatched,
        snapshot.counts.failed,
      ].join('|')
    })

    watch(localStoreKey, () => {
      if (search.show.value)
        refreshLocal()
    })

    const unsubscribeLocalSearch = mediaLibrary.subscribeLocalSearchSnapshot?.((snapshot) => {
      if (!search.show.value)
        return
      const current = mediaSourceId.value
      if (current && snapshot.sourceId !== current)
        return
      localRequest += 1
      localSnapshot.value = snapshot
    })

    watch(() => currentFolderScope.value?.cid, (cid, previous) => {
      if (!search.show.value || scopeMode.value !== 'current')
        return
      if (!cid) {
        scopeMode.value = 'all'
        selectionPinned = false
        selectedKey.value = undefined
        scheduleRemote({ immediate: true })
        ensureSelection(true)
      }
      else if (previous && cid !== previous) {
        selectionPinned = false
        selectedKey.value = undefined
        scheduleRemote({ immediate: true })
        ensureSelection(true)
      }
    })

    watch(searchSourceId, (next, previous) => {
      if (next === previous)
        return
      cancelRemote()
      folderMeta.reset()
      requestGate.reset()
      remoteItems.value = []
      remoteTotal.value = 0
      remotePhase.value = 'idle'
      remoteFailure.value = undefined
      selectionPinned = false
      selectedKey.value = undefined
      if (localSnapshot.value.sourceId && localSnapshot.value.sourceId !== next)
        localSnapshot.value = emptyLocalSearchSnapshot(next)
      if (!search.show.value)
        return
      refreshLocal()
      if (query.value.trim())
        scheduleRemote({ immediate: true })
      ensureSelection(true)
    }, { flush: 'sync' })

    const desiredFolderParentIds = computed(() => {
      const keyword = query.value.trim()
      void searchSourceId.value
      if (!search.show.value || !keyword)
        return []
      const ids = new Set<string>()
      const add = (cid: string | undefined, options: { ignoreKnownPath?: boolean, requireSelfMeta?: boolean } = {}) => {
        if (!cid || cid === '0')
          return
        const resolved = options.requireSelfMeta ? folderMeta.hasSelfMeta(cid) : folderMeta.metas.has(cid)
        if (resolved)
          return
        if (!options.ignoreKnownPath && knownFolderPath(cid))
          return
        ids.add(cid)
      }
      for (const row of rows.value) {
        if (row.type === 'folder') {
          // 可见文件夹按需取自身元信息以展示项数，最多 3 行（shownFolders 上限）；
          // 仅祖先路径缓存不算自身信息，仍需补拉 count。
          add(row.result.cid, { ignoreKnownPath: true, requireSelfMeta: true })
        }
        else if (row.type === 'file') {
          add(row.result.parentId)
        }
      }
      if (scope.value.mode === 'current') {
        for (const cid of scopeCandidateParentIds(localSnapshot.value, query.value, folderParents.value, { folder: scope.value.folder })) {
          if (cid !== scope.value.folder.cid)
            add(cid)
        }
      }
      return [...ids].sort()
    })

    const folderDemandKey = computed(() => rows.value.map(row => row.key).join('\u0000'))
    let folderMetaContext = ''
    watch(
      [
        desiredFolderParentIds,
        () => `${searchSourceId.value}|${scope.value.mode === 'current' ? scope.value.folder.cid : 'all'}|${query.value.trim()}|${folderMetaRetryToken.value}`,
        folderDemandKey,
      ],
      ([ids, context, demandKey]) => {
        const retryFailed = context !== folderMetaContext
        folderMetaContext = context
        folderMeta.sync(ids, { retryFailed, demandKey })
      },
      { flush: 'sync', immediate: true },
    )

    onScopeDispose(() => {
      cancelRemote()
      requestGate.dispose()
      unsubscribeLocalSearch?.()
      localRequest++
    })

    function knownFolderPath(cid: string | undefined): string | undefined {
      if (!cid)
        return undefined
      if (cid === '0')
        return ALL_FILES_LABEL
      const folder = currentFolderScope.value
      if (folder && folder.cid === cid)
        return folder.path
      return folderMeta.metas.get(cid)?.path
    }

    function renderHighlighted(text: string) {
      return splitHighlight(text, query.value).map((part, index) =>
        part.match ? <mark key={index} class="gso-hl">{part.text}</mark> : part.text,
      )
    }

    function renderMetaParts(parts: readonly MetaPart[]) {
      return parts.map((part, index) => (
        <Fragment key={`${index}:${part.text}`}>
          {index > 0 && <span class="gso-dot" aria-hidden="true" />}
          <span class={part.class}>{part.text}</span>
        </Fragment>
      ))
    }

    function renderEmptyMessage(options: { icon: IconValue, title: string, desc: string, error?: boolean }) {
      return (
        <div class="gso-empty" role="status">
          <div class={['gso-empty-icon', options.error && 'gso-empty-icon--error']} aria-hidden="true">
            <Icon name={options.icon} size="md" />
          </div>
          <div class="gso-empty-copy">
            <h4 class="gso-empty-title">{options.title}</h4>
            <p class="gso-empty-desc">{options.desc}</p>
          </div>
        </div>
      )
    }

    function renderFilmContent(row: FilmRow) {
      const { film, reason, rating, source, versionCount } = row.result
      const parts: MetaPart[] = []
      if (reason)
        parts.push({ text: reason, class: 'gso-reason' })
      if (film.year !== undefined)
        parts.push({ text: String(film.year) })
      if (film.genres.length)
        parts.push({ text: film.genres.join(' / ') })
      parts.push({ text: `${versionCount} 个版本` })
      return (
        <>
          <div class="gso-poster">
            <Icon name={I.FILE_VIDEO} size="sm" aria-hidden="true" />
            {film.posterUrl && (
              <img
                src={film.posterUrl}
                alt=""
                loading="lazy"
                onError={(event) => {
                  (event.currentTarget as HTMLImageElement).style.display = 'none'
                }}
              />
            )}
          </div>
          <div class="gso-row-main">
            <div class="gso-row-title">{renderHighlighted(film.title)}</div>
            <div class="gso-row-sub">{renderMetaParts(parts)}</div>
          </div>
          {(rating !== undefined || source) && (
            <div class="gso-row-side">
              {rating !== undefined && (
                <span class="gso-rating">
                  <Icon name={I.STAR_FILL} size="xs" aria-hidden="true" />
                  {rating.toFixed(1)}
                </span>
              )}
              {source && <span class="gso-source">{source}</span>}
            </div>
          )}
        </>
      )
    }

    function renderFolderContent(row: FolderRow) {
      const folder = row.result
      const meta = folderMeta.metas.get(folder.cid)
      const parentPath = knownFolderPath(folder.parentId) ?? meta?.parentPath
      const parts: MetaPart[] = []
      if (meta?.count !== undefined)
        parts.push({ text: `${meta.count} 项` })
      if (parentPath)
        parts.push({ text: parentPath })
      if (!parts.length)
        parts.push({ text: '文件夹' })
      return (
        <>
          <div class="gso-icon-box gso-icon-box--folder">
            <Icon name={I.FILE_FOLDER} size="sm" aria-hidden="true" />
          </div>
          <div class="gso-row-main">
            <div class="gso-row-title">{renderHighlighted(folder.name)}</div>
            <div class="gso-row-sub">{renderMetaParts(parts)}</div>
          </div>
          <div class="gso-row-side">
            <span class="gso-badge">文件夹</span>
          </div>
        </>
      )
    }

    function renderFileContent(row: Extract<SearchRow, { type: 'file' }>) {
      const file = row.result
      const visual = fileVisual(file.kind)
      const { base, ext } = splitFileNameForDisplay(file.name)
      const fullParentPath = knownFolderPath(file.parentId)
      const parentPath = fullParentPath ?? (file.path ? fileDisplayPath(file.path) : undefined)
      const parts: MetaPart[] = []
      if (parentPath)
        parts.push({ text: parentPath })
      if (file.qualityTags.length)
        parts.push({ text: file.qualityTags.join(' / ') })
      if (file.sizeBytes > 0)
        parts.push({ text: format.fileSize(file.sizeBytes) })
      if (file.modifiedAtMs > 0) {
        const date = format.date(file.modifiedAtMs)
        if (date)
          parts.push({ text: date })
      }
      if (!parts.length)
        parts.push({ text: file.kind === 'video' ? '视频' : '文件' })
      return (
        <>
          <div class={['gso-icon-box', `gso-icon-box--${visual.variant}`]}>
            <Icon name={visual.icon} size="sm" aria-hidden="true" />
          </div>
          <div class="gso-row-main">
            <div class="gso-row-title">
              {renderHighlighted(base)}
              {ext && <span class="gso-file-ext">{renderHighlighted(ext)}</span>}
            </div>
            <div class="gso-row-sub">{renderMetaParts(parts)}</div>
          </div>
          <div class="gso-row-side">
            <span class="gso-badge">{file.ext ? file.ext.toUpperCase() : '文件'}</span>
          </div>
        </>
      )
    }

    function renderTagContent(row: Extract<SearchRow, { type: 'tag' }>) {
      const tag = row.result
      return (
        <>
          <div class="gso-icon-box gso-icon-box--tag">
            <Icon name={I.TAG} size="sm" aria-hidden="true" />
          </div>
          <div class="gso-row-main">
            <div class="gso-row-title">
              <span class="gso-hash">#</span>
              {renderHighlighted(tag.name)}
            </div>
            <div class="gso-row-sub">
              {renderMetaParts([{ text: tag.count !== undefined ? `${tag.count} 个文件` : '按标签搜索' }])}
            </div>
          </div>
          <div class="gso-row-side">
            <span class="gso-badge">标签</span>
          </div>
        </>
      )
    }

    function renderRowContent(row: OverlayRow) {
      switch (row.type) {
        case 'film':
          return renderFilmContent(row)
        case 'folder':
          return renderFolderContent(row)
        case 'file':
          return renderFileContent(row)
        case 'tag':
          return renderTagContent(row)
        case 'more-files':
          return (
            <>
              <div class="gso-icon-box">
                <Icon name={I.MORE} size="sm" aria-hidden="true" />
              </div>
              <div class="gso-row-main">
                <div class="gso-row-title">
                  {`还有 ${row.count} 个匹配文件`}
                </div>
                <div class="gso-row-sub">在全部结果里查看完整列表</div>
              </div>
              <div class="gso-row-side">
                <kbd class="gso-kbd">
                  {modLabel}
                  ↵
                </kbd>
              </div>
            </>
          )
        case 'view-all':
          return (
            <>
              <div class="gso-icon-box">
                <Icon name={I.MORE} size="sm" aria-hidden="true" />
              </div>
              <div class="gso-row-main">
                <div class="gso-row-title">查看全部文件结果</div>
                <div class="gso-row-sub">筛选、排序与批量操作在结果页</div>
              </div>
              <div class="gso-row-side">
                <kbd class="gso-kbd">
                  {modLabel}
                  ↵
                </kbd>
              </div>
            </>
          )
        case 'recovery-scope':
          return (
            <>
              <div class="gso-icon-box">
                <Icon name={I.SEARCH} size="sm" aria-hidden="true" />
              </div>
              <div class="gso-row-main">
                <div class="gso-row-title">
                  在全部文件中搜索「
                  {renderHighlighted(row.query)}
                  」
                </div>
                <div class="gso-row-sub">
                  当前只搜了「
                  {row.folderName}
                  」及子文件夹
                </div>
              </div>
              <div class="gso-row-side">
                <kbd class="gso-kbd">↵</kbd>
              </div>
            </>
          )
        case 'retry': {
          const rateLimited = remoteFailure.value?.kind === 'rate_limited'
          return (
            <>
              <div class="gso-icon-box gso-icon-box--error">
                <Icon name={I.STATUS_ERROR} size="sm" aria-hidden="true" />
              </div>
              <div class="gso-row-main">
                <div class="gso-row-title">
                  {rateLimited ? '请求过于频繁，稍后再试' : '重新搜索整个网盘'}
                </div>
                <div class="gso-row-sub">
                  {rateLimited
                    ? (row.hasLocal ? '本机结果仍然可用；稍后按 Enter 重试' : '网盘暂时限流；稍后按 Enter 重试')
                    : (row.hasLocal ? '网盘搜索没有响应，本机结果仍然可用' : '上一次请求没有响应')}
                </div>
              </div>
              <div class="gso-row-side">
                <kbd class="gso-kbd">↵</kbd>
              </div>
            </>
          )
        }
        case 'history':
          return (
            <>
              <div class="gso-icon-box">
                <Icon name={I.HISTORY} size="sm" aria-hidden="true" />
              </div>
              <div class="gso-row-main">
                <div class="gso-row-title">{row.query}</div>
              </div>
              <div class="gso-row-side">
                <kbd class="gso-kbd">↵</kbd>
              </div>
            </>
          )
      }
    }

    function renderRow(row: OverlayRow) {
      const index = rowIndexByKey.value.get(row.key) ?? -1
      const selected = selectedKey.value === row.key
      return (
        <div
          key={row.key}
          id={`${id}-option-${index}`}
          role="option"
          aria-selected={selected}
          data-type={row.type}
          data-key={row.key}
          class={['gso-row', selected && 'gso-row--selected']}
          onMousedown={(event: MouseEvent) => event.preventDefault()}
          onMousemove={() => {
            selectionPinned = true
            if (selectedKey.value !== row.key)
              selectedKey.value = row.key
          }}
          onClick={() => activateRow(row, { shift: false })}
        >
          {renderRowContent(row)}
        </div>
      )
    }

    function renderGroups() {
      return displayGroups.value.map(group => (
        <div key={group.key} class="gso-group" data-group={group.kind}>
          {group.label && (
            <div class="gso-group-label" aria-hidden="true">
              <span>{group.label}</span>
              {group.count !== undefined && <em class="gso-group-count">{group.count}</em>}
            </div>
          )}
          {group.rows.map(row => renderRow(row))}
        </div>
      ))
    }

    function renderLoadingState() {
      return (
        <div class="gso-group" role="status" aria-live="polite">
          <div class="gso-group-label" aria-hidden="true">
            <span>搜索中</span>
          </div>
          {[0, 1, 2].map(index => (
            <div key={index} class="gso-skeleton" aria-hidden="true">
              <div class="gso-skeleton-thumb" />
              <div class="gso-skeleton-lines">
                <div class="gso-skeleton-line gso-skeleton-line--title" />
                <div class="gso-skeleton-line gso-skeleton-line--sub" />
              </div>
            </div>
          ))}
          <div class="gso-status">
            <span class="gso-spinner" aria-hidden="true" />
            <span>正在搜索整个网盘…</span>
          </div>
        </div>
      )
    }

    function renderBody() {
      const keyword = query.value.trim()
      if (!keyword) {
        if (!historyItems.value.length) {
          return renderEmptyMessage({
            icon: I.SEARCH,
            title: '搜索影片、文件或标签',
            desc: '输入片名、文件名、演员、类型或年份的一部分。',
          })
        }
        return (
          <>
            {renderGroups()}
            <div class="gso-tip-line" aria-hidden="true">
              <Icon name={I.SEARCH} size="xs" />
              <span>试试片名、文件名、演员或标签</span>
            </div>
          </>
        )
      }

      const current = results.value
      if (current.total > 0) {
        return (
          <>
            {renderGroups()}
            {remotePhase.value === 'loading' && (
              <div class="gso-status" role="status" aria-live="polite">
                <span class="gso-spinner" aria-hidden="true" />
                <span>正在搜索整个网盘…</span>
              </div>
            )}
          </>
        )
      }
      if (remotePhase.value === 'loading' || remotePhase.value === 'idle')
        return renderLoadingState()
      if (remotePhase.value === 'error') {
        const rateLimited = remoteFailure.value?.kind === 'rate_limited'
        return (
          <>
            {renderEmptyMessage({
              icon: I.STATUS_ERROR,
              error: true,
              title: rateLimited ? '请求过于频繁，稍后再试' : '网盘搜索没有响应',
              desc: rateLimited
                ? '115 暂时限制了搜索请求。可以稍后按 Enter 重试，或换一个更短的关键词。'
                : '本机索引里也没有命中。可以重试，或换一个更短的关键词。',
            })}
            {renderGroups()}
          </>
        )
      }
      return (
        <>
          {renderEmptyMessage({
            icon: I.SEARCH,
            title: `没有找到「${keyword}」`,
            desc: scope.value.mode === 'current'
              ? `现在只搜了「${scope.value.folder.name}」及子文件夹。`
              : '换个更短的关键词，或只输入片名、文件名的一部分。',
          })}
          {renderGroups()}
        </>
      )
    }

    function enterHintLabel(row: OverlayRow | undefined): string | undefined {
      if (!row)
        return undefined
      switch (row.type) {
        case 'history':
          return '搜索'
        case 'film':
          return '播放'
        case 'file':
          return row.result.kind === 'video' && row.result.pickCode ? '播放' : '定位'
        case 'folder':
          return '进入'
        case 'tag':
          return '按标签搜索'
        case 'more-files':
        case 'view-all':
          return '查看全部'
        case 'recovery-scope':
          return '搜索全部'
        case 'retry':
          return '重试'
      }
    }

    function renderHeader() {
      const folder = currentFolderScope.value
      return (
        <div class="gso-header">
          <Icon name={I.SEARCH} size="sm" class="gso-header-icon" aria-hidden="true" />
          <Input
            ref={input}
            variant="plain"
            size="lg"
            class="gso-input"
            role="combobox"
            aria-label="全局搜索"
            aria-expanded={!!query.value.trim() && rows.value.length > 0}
            aria-autocomplete="list"
            aria-controls={`${id}-listbox`}
            aria-activedescendant={selectedRow.value ? `${id}-option-${selectedIndex.value}` : undefined}
            autocomplete="off"
            spellcheck={false}
            placeholder="搜索影片、文件名、演员、类型或标签…"
            value={query.value}
            onInput={(event) => {
              if (composing.value || (event as InputEvent).isComposing)
                return
              setQuery((event.target as HTMLInputElement).value)
            }}
            onCompositionstart={() => {
              composing.value = true
            }}
            onCompositionend={(event) => {
              composing.value = false
              setQuery((event.target as HTMLInputElement).value)
            }}
          />
          {folder && (
            <button
              type="button"
              class={['gso-scope', scopeMode.value === 'current' && 'gso-scope--current']}
              aria-label={`搜索范围：${scopeLabel.value}，按 Tab 切换`}
              title="切换搜索范围（Tab）"
              onMousedown={(event: MouseEvent) => event.preventDefault()}
              onClick={(event: MouseEvent) => {
                event.preventDefault()
                toggleScope()
              }}
            >
              <Icon name={I.FILE_FOLDER} size="xs" aria-hidden="true" />
              <span class="gso-scope-text">{scopeLabel.value}</span>
              <kbd class="gso-kbd">Tab</kbd>
            </button>
          )}
          {query.value && (
            <Button
              aria-label="清除输入"
              variant="ghost"
              size="xs"
              shape="square"
              class="gso-clear"
              onClick={() => {
                clearQuery()
                focusInput()
              }}
            >
              <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
            </Button>
          )}
        </div>
      )
    }

    function renderFooter() {
      const row = selectedRow.value
      const keyword = query.value.trim()
      const hints: { key: string, label: string }[] = []
      if (rows.value.length)
        hints.push({ key: '↑↓', label: '选择' })
      const enterLabel = enterHintLabel(row)
      if (enterLabel)
        hints.push({ key: '↵', label: enterLabel })
      const filePrimaryLocates = row?.type === 'file'
        && (row.result.kind !== 'video' || !row.result.pickCode)
      if (row && (row.type === 'film' || row.type === 'folder' || (row.type === 'file' && !filePrimaryLocates)))
        hints.push({ key: '⇧↵', label: '定位' })
      if (currentFolderScope.value)
        hints.push({ key: 'Tab', label: scopeMode.value === 'all' ? '当前文件夹' : '全部文件' })
      const canViewAll = !!keyword && results.value.canViewAll
      return (
        <PanelFooter class="gso-footer">
          {hints.map(hint => (
            <span key={`${hint.key}:${hint.label}`} class="gso-footer-hint">
              <kbd class="gso-kbd">{hint.key}</kbd>
              <span>{hint.label}</span>
            </span>
          ))}
          <span class="gso-footer-right">
            {canViewAll && (
              <span class="gso-footer-hint">
                <kbd class="gso-kbd">
                  {modLabel}
                  ↵
                </kbd>
                <span>全部结果</span>
              </span>
            )}
            <span class="gso-footer-hint">
              <kbd class="gso-kbd">Esc</kbd>
              <span>{query.value ? '清空' : '关闭'}</span>
            </span>
          </span>
        </PanelFooter>
      )
    }

    return () => (
      <Dialog
        open={search.show.value}
        label="全局搜索"
        size="lg"
        class="global-search-dialog sm:items-start sm:pt-[12dvh] [&_.ui-dialog__content]:flex [&_.ui-dialog__content]:min-h-0 [&_.ui-dialog__content]:flex-col [&_.ui-dialog__content]:overflow-hidden [&_.ui-dialog__content]:p-0 [&_.ui-dialog__panel]:max-h-[min(78dvh,46rem)] [&_.ui-dialog__panel]:max-w-[43rem]"
        inset={false}
        immersive={false}
        closeOnEscape={false}
        initialFocus={() => input.value?.element ?? null}
        onKeydown={onDialogKeydown}
        onUpdate:open={(open: boolean) => {
          if (!open && search.show.value)
            search.close()
        }}
      >
        <div class="gso-root">
          {renderHeader()}
          <PanelScrollArea ref={list} density="compact" inset="none" class="gso-body">
            <div id={`${id}-listbox`} role="listbox" aria-label="搜索结果" class="gso-body-inner">
              {renderBody()}
            </div>
          </PanelScrollArea>
          {renderFooter()}
        </div>
      </Dialog>
    )
  },
})
