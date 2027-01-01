import type { DraftScopeFolder } from './MediaLibraryFolderPicker'
import type { HostLibraryErrorInfo, LibraryScope } from '@/mediaLibrary'
import { issueCounts } from '@115master/media-library'
import { Button, Loading, SegmentedControl, useToast } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { usePreferencesDialog, usePreferencesDialogState } from '@/components/Preferences/dialog'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useNestedScroll } from '@/hooks/useNestedScroll'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import MatchEditor from './MatchEditor'
import MediaLibraryAuditView from './MediaLibraryAuditView'
import MediaLibraryEmptyIllustration from './MediaLibraryEmptyIllustration'
import MediaLibraryFolderPicker from './MediaLibraryFolderPicker'
import { createMediaLibraryAuditQueryState, provideMediaLibraryAuditQueryState, useMediaLibraryPanelRoute } from './panelRoute'
import './mediaLibrary.css'

const SCOPE_OPTIONS = [
  { value: 'all' as const, label: '整个网盘' },
  { value: 'folders' as const, label: '仅选定目录' },
]

function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}

function formatScopeSummary(scope: LibraryScope): string {
  if (scope.mode === 'all')
    return '整个网盘'
  if (scope.folders.length === 1)
    return scope.folders[0]!.name
  return `${scope.folders.length} 个目录`
}

function formatEnableError(error: unknown): string {
  if (error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message))
    return error.message
  return '开启影库失败，请稍后重试'
}

function toScopeFolders(folders: readonly DraftScopeFolder[]) {
  return folders.map(({ cid, name, path, ancestorIds, pathSegments }) => ({
    cid,
    name,
    ...(path ? { path } : {}),
    ...(ancestorIds ? { ancestorIds } : {}),
    ...(pathSegments?.length ? { pathSegments } : {}),
  }))
}

function describeLibraryError(error: HostLibraryErrorInfo | undefined) {
  switch (error?.kind) {
    case 'auth':
      return {
        title: '登录状态已失效',
        description: error.message || '请重新登录后重试。',
        action: '重新登录',
      }
    case 'captcha':
      return {
        title: '需要完成人机验证',
        description: error.message || '请完成人机验证后重试。',
        action: '去验证',
      }
    case 'rate_limit':
      return {
        title: '网盘请求过于频繁',
        description: error.message || '请稍后重试。',
        action: '稍后重试',
      }
    case 'folder_unavailable':
      return {
        title: '所选目录已不可用',
        description: error.message || '原目录可能已被移动或删除，请重新选择扫描目录。',
        action: '重新选择',
      }
    default:
      return {
        title: '暂时无法连接网盘',
        description: error?.message || '请检查网络后重试。已匹配的影片仍可查看。',
        action: '重试',
      }
  }
}

function formatUpdatedRelative(timestampMs: number | undefined): string {
  if (!timestampMs)
    return '刚刚更新'
  const diffMin = Math.floor((Date.now() - timestampMs) / 60_000)
  if (diffMin < 1)
    return '刚刚更新'
  if (diffMin < 60)
    return `${diffMin} 分钟前更新`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24)
    return `${diffHour} 小时前更新`
  return `${Math.floor(diffHour / 24)} 天前更新`
}

export const MediaLibraryPanel = defineComponent({
  name: 'MediaLibraryPanel',
  setup() {
    if (!getActivePinia())
      return () => null

    const mediaLibrary = useMediaLibraryStore()
    const browsing = useBrowsingPreferences()
    const auditQueryState = createMediaLibraryAuditQueryState()
    provideMediaLibraryAuditQueryState(auditQueryState)
    useMediaLibraryPanelRoute(mediaLibrary, auditQueryState, () => handleBack())
    const toast = useToast()
    const openPreferences = usePreferencesDialog()
    const preferencesState = usePreferencesDialogState()
    const panelRef = ref<HTMLElement | null>(null)
    const bodyRef = ref<HTMLElement>()
    const titleRef = ref<HTMLElement | null>(null)
    const editor = ref<{ back: () => boolean }>()
    const visible = computed(() => mediaLibrary.panelOpen || !!mediaLibrary.matchEditor)
    const route = useRoute()
    watch(() => route.fullPath, () => {
      mediaLibrary.matchEditor = undefined
    })
    watch(() => mediaLibrary.matchEditor, (target, previous) => {
      if (target)
        void nextTick(() => titleRef.value?.focus({ preventScroll: true }))
      else if (previous)
        void nextTick(() => previous.trigger.isConnected && previous.trigger.focus({ preventScroll: true }))
    })
    useNestedScroll(() => {
      if (!mediaLibrary.panelOpen || mediaLibrary.panelView === 'home')
        return 0
      return mediaLibrary.panelView === 'pick' && mediaLibrary.displayState !== 'unopened' ? 2 : 1
    }, () => bodyRef.value)
    const sourcesRowRef = ref<HTMLButtonElement | null>(null)
    const isModal = useMediaQuery('(max-width: 1120px)')
    let inertElements: HTMLElement[] = []
    let outsidePointerDown = false

    const draftMode = ref<'all' | 'folders'>('all')
    const draftFolders = ref<DraftScopeFolder[]>([])
    const previousDraftMode = ref<'all' | 'folders'>('all')
    const previousDraftFolders = ref<DraftScopeFolder[]>([])
    const submitting = ref(false)
    const actionPending = ref(false)
    const enableError = ref('')
    const liveMessage = ref('')

    function syncDraftFromSnapshot() {
      const scope = mediaLibrary.snapshot.scope
      const mode = scope.mode
      const folders = scope.folders.map(item => ({ ...item }))
      draftMode.value = mode
      draftFolders.value = folders.map(item => ({ ...item }))
      previousDraftMode.value = mode
      previousDraftFolders.value = folders.map(item => ({ ...item }))
    }

    syncDraftFromSnapshot()

    const enableBusy = computed(() => Boolean(mediaLibrary.enabling) || submitting.value)
    function clearInertBackground() {
      for (const element of inertElements)
        element.removeAttribute('inert')
      inertElements = []
    }

    function applyInertBackground() {
      clearInertBackground()
      const panel = panelRef.value
      const parent = panel?.parentElement
      if (!panel || !parent)
        return
      for (const child of Array.from(parent.children)) {
        if (child === panel || child.getAttribute('data-ml-backdrop') !== null)
          continue
        if (!(child instanceof HTMLElement) || child.hasAttribute('inert'))
          continue
        child.setAttribute('inert', '')
        inertElements.push(child)
      }
    }

    // 桌面没有遮罩，点击面板外侧也只应返回，避免同时触发背景操作。
    watch(panelRef, (panel) => {
      if (panel)
        applyInertBackground()
      else
        clearInertBackground()
    }, { flush: 'post' })

    watch(
      visible,
      (open, wasOpen) => {
        if (open) {
          enableError.value = ''
          syncDraftFromSnapshot()
          void nextTick(() => {
            panelRef.value?.focus({ preventScroll: true })
          })
        }
        else if (wasOpen) {
          const target = mediaLibrary.returnFocusTarget
          mediaLibrary.returnFocusTarget = null
          // 浏览器会忽略对 inert 背景的聚焦。
          clearInertBackground()
          if (target?.isConnected)
            target.focus({ preventScroll: true })
        }
      },
    )

    watch(
      [() => mediaLibrary.snapshot.enabled, () => mediaLibrary.snapshot.scope],
      () => {
        if (!mediaLibrary.panelOpen)
          return
        syncDraftFromSnapshot()
      },
    )

    watch(
      () => preferencesState.visible.value,
      (visible, wasVisible) => {
        if (!visible && wasVisible && mediaLibrary.panelOpen) {
          void nextTick(() => {
            (sourcesRowRef.value ?? panelRef.value)?.focus({ preventScroll: true })
          })
        }
      },
    )

    watch(
      () => mediaLibrary.displayState,
      (state, prev) => {
        if (state === prev)
          return
        if (state === 'ready')
          liveMessage.value = '影库已就绪'
        else if (state === 'building')
          liveMessage.value = '正在更新影库'
        else if (state === 'retrying')
          liveMessage.value = `${mediaLibrary.snapshot.counts.retrying} 项等待自动重试`
        else if (state === 'paused')
          liveMessage.value = '影库后台已暂停'
        else if (state === 'error')
          liveMessage.value = '影库需要处理'
      },
    )

    function focusableInPanel(): HTMLElement[] {
      const panel = panelRef.value
      if (!panel)
        return []
      return Array.from(panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )).filter(element => !element.closest('[inert]') && element.getAttribute('aria-hidden') !== 'true')
    }

    function trapModalFocus(event: KeyboardEvent) {
      const panel = panelRef.value
      if (!panel)
        return
      const focusables = focusableInPanel()
      if (!focusables.length) {
        event.preventDefault()
        panel.focus({ preventScroll: true })
        return
      }
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const active = document.activeElement
      const inside = active instanceof Node && panel.contains(active)
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault()
          last.focus()
        }
      }
      else if (!inside || active === last) {
        event.preventDefault()
        first.focus({ preventScroll: true })
      }
    }

    function handleKeydown(event: KeyboardEvent) {
      if (!visible.value || preferencesState.visible.value || event.isComposing)
        return
      if (event.key === 'Tab' && isModal.value) {
        trapModalFocus(event)
        return
      }
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      event.preventDefault()
      handleBack()
    }

    function handleDocumentPointerDown(event: PointerEvent) {
      if (!visible.value || isModal.value || preferencesState.visible.value) {
        outsidePointerDown = false
        return
      }
      const target = event.target
      outsidePointerDown = !(target instanceof Node && panelRef.value?.contains(target))
    }

    function handleDocumentClick(event: MouseEvent) {
      if (!visible.value || isModal.value || preferencesState.visible.value) {
        outsidePointerDown = false
        return
      }
      if (!outsidePointerDown)
        return
      outsidePointerDown = false
      const target = event.target
      if (target instanceof Node && panelRef.value?.contains(target))
        return
      handleBack()
    }

    if (typeof window !== 'undefined')
      window.addEventListener('keydown', handleKeydown)
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', handleDocumentPointerDown, true)
      document.addEventListener('click', handleDocumentClick, true)
    }

    onBeforeUnmount(() => {
      clearInertBackground()
      if (typeof window !== 'undefined')
        window.removeEventListener('keydown', handleKeydown)
      if (typeof document !== 'undefined') {
        document.removeEventListener('pointerdown', handleDocumentPointerDown, true)
        document.removeEventListener('click', handleDocumentClick, true)
      }
    })

    function handleBack() {
      if (mediaLibrary.matchEditor) {
        if (!editor.value?.back())
          mediaLibrary.matchEditor = undefined
        return
      }
      const view = mediaLibrary.panelView
      if (view === 'pick') {
        if (mediaLibrary.displayState !== 'unopened') {
          draftMode.value = previousDraftMode.value
          draftFolders.value = previousDraftFolders.value.map(item => ({ ...item }))
        }
        mediaLibrary.setPanelView(mediaLibrary.displayState === 'unopened' ? 'home' : 'scope')
        return
      }
      if (view === 'scope' || view === 'results') {
        syncDraftFromSnapshot()
        mediaLibrary.setPanelView('home')
        return
      }
      mediaLibrary.closePanel()
    }

    function dropUnavailableDraftFolders(): DraftScopeFolder[] {
      const error = mediaLibrary.snapshot.error
      if (error?.kind !== 'folder_unavailable' || !error.unavailableFolderIds?.length)
        return []
      const unavailable = new Set(error.unavailableFolderIds)
      const removed = draftFolders.value.filter(item => unavailable.has(item.cid))
      if (removed.length)
        draftFolders.value = draftFolders.value.filter(item => !unavailable.has(item.cid))
      return removed
    }

    function rememberDraft() {
      if (mediaLibrary.displayState === 'unopened')
        mediaLibrary.setScopeDraft({ mode: draftMode.value, folders: toScopeFolders(draftFolders.value) })
    }

    function openFolderPicker() {
      enableError.value = ''
      const removed = dropUnavailableDraftFolders()
      if (removed.length)
        toast.info(`已移除不可用目录：${removed.map(item => item.name).join('、')}`)
      previousDraftMode.value = draftMode.value
      previousDraftFolders.value = draftFolders.value.map(item => ({ ...item }))
      draftMode.value = 'folders'
      rememberDraft()
      mediaLibrary.setPanelView('pick')
    }

    function handleScopeModeChange(mode: 'all' | 'folders') {
      enableError.value = ''
      if (mode === 'folders') {
        openFolderPicker()
        return
      }
      draftMode.value = 'all'
      rememberDraft()
    }

    function handleFolderPickerConfirm() {
      if (draftFolders.value.length === 0)
        return
      enableError.value = ''
      draftMode.value = 'folders'
      mediaLibrary.setPanelView(mediaLibrary.displayState === 'unopened' ? 'home' : 'scope')
    }

    async function handleEnable() {
      if (submitting.value)
        return
      if (draftMode.value === 'folders' && draftFolders.value.length === 0)
        return
      submitting.value = true
      enableError.value = ''
      try {
        const nextScope: LibraryScope = draftMode.value === 'all'
          ? { mode: 'all', folders: [] }
          : {
              mode: 'folders',
              folders: toScopeFolders(draftFolders.value),
            }
        await mediaLibrary.enable(nextScope)
        mediaLibrary.setPanelView('home')
      }
      catch (error) {
        enableError.value = formatEnableError(error)
      }
      finally {
        submitting.value = false
      }
    }

    async function handleApplyScope() {
      if (submitting.value)
        return
      if (draftMode.value === 'folders' && draftFolders.value.length === 0)
        return
      submitting.value = true
      const nextScope: LibraryScope = draftMode.value === 'all'
        ? { mode: 'all', folders: [] }
        : {
            mode: 'folders',
            folders: toScopeFolders(draftFolders.value),
          }
      try {
        const pending = mediaLibrary.updateScope(nextScope)
        mediaLibrary.setPanelView('home')
        await pending
      }
      catch (error) {
        toast.error(error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message)
          ? error.message
          : '更新扫描范围失败，请稍后重试')
      }
      finally {
        submitting.value = false
      }
    }

    async function handleRetry() {
      if (actionPending.value)
        return
      if (mediaLibrary.snapshot.error?.kind === 'folder_unavailable') {
        syncDraftFromSnapshot()
        openFolderPicker()
        return
      }
      actionPending.value = true
      try {
        if (mediaLibrary.snapshot.backgroundPaused)
          await mediaLibrary.triggerIncrementalSync({ reason: 'manual' })
        else
          await mediaLibrary.resumeBackground()
      }
      finally {
        actionPending.value = false
      }
    }

    async function handleErrorAction() {
      if (actionPending.value)
        return
      const error = mediaLibrary.snapshot.error
      if (error?.kind === 'folder_unavailable') {
        syncDraftFromSnapshot()
        openFolderPicker()
        return
      }
      if (error?.kind === 'auth') {
        actionPending.value = true
        try {
          const { showLogin } = await import('@/app/login')
          await showLogin(error.message || '登录已过期，请重新登录。')
        }
        finally {
          actionPending.value = false
        }
        return
      }
      if (error?.kind === 'captcha') {
        actionPending.value = true
        try {
          const { openDrive115Captcha } = await import('@/utils/drive115Instance')
          await openDrive115Captcha()
        }
        catch {
          // 验证弹窗失败时保留当前错误提示，由用户重试
        }
        finally {
          actionPending.value = false
        }
        return
      }
      await handleRetry()
    }

    async function handlePause() {
      if (actionPending.value)
        return
      actionPending.value = true
      try {
        await mediaLibrary.pauseBackground()
      }
      finally {
        actionPending.value = false
      }
    }

    async function handleResume() {
      if (actionPending.value)
        return
      actionPending.value = true
      try {
        await mediaLibrary.resumeBackground()
      }
      finally {
        actionPending.value = false
      }
    }

    async function handleSyncNow() {
      if (actionPending.value)
        return
      actionPending.value = true
      toast.info('已开始同步，正在检查新增视频')
      try {
        await mediaLibrary.triggerIncrementalSync({ reason: 'manual' })
      }
      finally {
        actionPending.value = false
      }
    }

    function openSources() {
      openPreferences(['library', 'sources'])
    }

    const panelTitle = computed(() => {
      switch (mediaLibrary.panelView) {
        case 'scope': return '扫描范围'
        case 'pick': return '选择目录'
        case 'results': return '匹配记录'
        default: return mediaLibrary.snapshot.enabled ? '扫描与匹配' : '影库'
      }
    })

    watch(
      () => mediaLibrary.panelView,
      () => {
        if (!mediaLibrary.panelOpen)
          return
        liveMessage.value = panelTitle.value
        void nextTick(() => {
          titleRef.value?.focus({ preventScroll: true })
        })
      },
    )

    function openPendingIssues() {
      auditQueryState.tab.value = 'issues'
      auditQueryState.keyword.value = ''
      auditQueryState.searchInput.value = ''
      auditQueryState.page.value = 1
      mediaLibrary.setPanelView('results')
    }

    function renderScopeSelector() {
      const selectedSummary = draftFolders.value.length
        ? formatScopeSummary({ mode: 'folders', folders: draftFolders.value })
        : '选择目录'
      const pathHint = draftFolders.value.length
        ? draftFolders.value.map(item => `/ ${item.path || item.name}`).join('、')
        : '请至少选择一个目录。'

      return (
        <div class="flex flex-col gap-2">
          <h3 class="ui-text-muted text-[13px] font-medium">扫描范围</h3>
          <SegmentedControl
            data-ml-scope-choice=""
            class="w-full"
            size="sm"
            aria-label="扫描范围"
            options={SCOPE_OPTIONS}
            modelValue={draftMode.value}
            onUpdate:modelValue={handleScopeModeChange}
          />
          {draftMode.value === 'folders' && (
            <>
              <div class="ml-group">
                <button
                  type="button"
                  class="ml-cell"
                  data-ml-pick-folders=""
                  onClick={openFolderPicker}
                >
                  <Icon name={I.FILE_FOLDER} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate">{selectedSummary}</span>
                  {draftFolders.value.length > 0 && (
                    <span class="ui-text-muted text-[13px]">更改</span>
                  )}
                  <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                </button>
              </div>
              <p class="ui-text-muted text-xs leading-relaxed">{pathHint}</p>
            </>
          )}
        </div>
      )
    }

    function renderEnablingState() {
      return (
        <div class="flex flex-col" data-ml-view="enabling" role="status" aria-live="polite">
          <MediaLibraryEmptyIllustration />
          <div class="mb-6 text-center">
            <h1 class="text-[23px] font-bold tracking-[-0.5px]">正在开启影库</h1>
            <p class="ui-text-muted mx-auto mt-2.5 max-w-[23em] text-sm leading-relaxed">
              正在准备账号信息，完成后会自动开始扫描网盘视频。
            </p>
          </div>
          <div class="flex items-center justify-center py-3">
            <Loading size="sm" />
          </div>
        </div>
      )
    }

    function renderFirstOnboarding() {
      const disabled = submitting.value || (draftMode.value === 'folders' && draftFolders.value.length === 0)
      return (
        <div class="flex flex-col" data-ml-view="first">
          <MediaLibraryEmptyIllustration />

          <div class="mb-6 text-center">
            <h1 class="text-[23px] font-bold tracking-[-0.5px]">开启影库</h1>
            <p class="ui-text-muted mx-auto mt-2.5 max-w-[23em] text-sm leading-relaxed">
              开启后会扫描网盘视频，自动匹配海报与简介
            </p>
          </div>

          {renderScopeSelector()}

          <Button
            color="primary"
            variant="solid"
            class="mt-5 mb-4 h-11 w-full rounded-xl font-semibold"
            disabled={disabled || mediaLibrary.isAccountReady === false}
            loading={submitting.value}
            data-ml-enable-btn=""
            onClick={handleEnable}
          >
            {draftMode.value === 'all' ? '开启并扫描整个网盘' : draftFolders.value.length ? `开启并扫描 ${draftFolders.value.length} 个目录` : '请选择扫描目录'}
          </Button>

          {enableError.value && (
            <p
              class="text-error -mt-2 mb-3 text-center text-xs"
              role="alert"
              data-ml-enable-error=""
            >
              {enableError.value}
            </p>
          )}

          <button
            ref={sourcesRowRef}
            type="button"
            class="ui-text-muted hover:text-base-content hover:bg-base-content/5 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg text-[13px] transition-colors"
            data-ml-sources-btn=""
            onClick={openSources}
          >
            <Icon name={I.SETTINGS} size="sm" aria-hidden="true" />
            <span>影片来源</span>
            <Icon name={I.RIGHT} size="xs" aria-hidden="true" />
          </button>
        </div>
      )
    }

    function renderActiveHome() {
      const snap = mediaLibrary.snapshot
      const state = mediaLibrary.displayState
      const pct = mediaLibrary.percent
      const isScanning = state === 'building' && snap.indexPhase === 'scanning_full'
      const total = snap.progressTotal ?? snap.counts.presentFiles
      const processed = snap.counts.processed
      const discoveredVideos = snap.scanProgress?.discoveredVideos ?? 0
      const totalHintVideos = snap.scanProgress?.totalHintVideos
      const issues = issueCounts(snap.counts)
      const retrying = snap.counts.retrying
      const updatedRelative = formatUpdatedRelative(snap.lastSyncAt)
      const countSummary = `${updatedRelative} · 共 ${formatCount(snap.counts.presentFiles)} 个视频 · 已处理 ${formatCount(processed)} 个`
      const showProgress = !isScanning && state !== 'ready' && state !== 'retrying' && snap.totalKnown && total > 0 && pct !== undefined
      const isEmptyReady = state === 'ready' && snap.counts.presentFiles === 0
      const isFolderError = state === 'error' && snap.error?.kind === 'folder_unavailable'
      const errorMeta = describeLibraryError(snap.error)
      const scanCountText = discoveredVideos > 0
        ? totalHintVideos !== undefined && totalHintVideos > 0
          ? `已发现 ${formatCount(discoveredVideos)} / ${formatCount(totalHintVideos)} 个视频`
          : `已发现 ${formatCount(discoveredVideos)} 个视频`
        : '正在统计视频总数'

      const autoMatchEnabled = browsing.autoMatchNewVideos.value
      const heroMeta = (() => {
        if (state === 'building') {
          if (isScanning) {
            return {
              icon: I.MEDIA_LIBRARY,
              iconClass: 'ml-state-icon',
              title: '正在扫描网盘视频目录',
              description: autoMatchEnabled
                ? discoveredVideos > 0
                  ? '扫描完成后会自动匹配海报与简介。'
                  : '正在统计视频总数，扫描完成后会自动匹配海报与简介。'
                : '自动匹配已关闭，扫描完成后可手动立即同步。',
            }
          }
          if (!snap.totalKnown) {
            return {
              icon: I.MEDIA_LIBRARY,
              iconClass: 'ml-state-icon',
              title: '正在查找视频',
              description: '找到视频后，海报和简介会陆续出现。',
            }
          }
          return {
            icon: I.MEDIA_LIBRARY,
            iconClass: 'ml-state-icon',
            title: '正在匹配海报与简介',
            description: `已找到 ${formatCount(snap.counts.presentFiles)} 个视频。可以边看边等。`,
          }
        }
        if (state === 'retrying') {
          return {
            icon: I.RESTART,
            iconClass: 'ml-state-icon',
            title: `${formatCount(retrying)} 项等待自动重试`,
            description: '其余影片已可查看；到期后会自动重试，匹配记录会继续更新。',
          }
        }
        if (state === 'paused') {
          return {
            icon: I.PAUSE,
            iconClass: 'ml-state-icon',
            title: '后台已暂停',
            description: '浏览长廊时，眼前和接下来的视频仍会优先加载封面。',
          }
        }
        if (state === 'error') {
          return {
            icon: I.MEDIA_LIBRARY_WARN,
            iconClass: 'ml-state-icon ml-state-icon--warn',
            title: errorMeta.title,
            description: errorMeta.description,
          }
        }
        return {
          icon: I.CHECK,
          iconClass: 'ml-state-icon ml-state-icon--ok',
          title: '影库已更新',
          description: isEmptyReady
            ? autoMatchEnabled
              ? '这个范围里还没有视频。添加后会自动匹配。'
              : '这个范围里还没有视频。添加后可手动立即同步。'
            : autoMatchEnabled
              ? '新视频会自动匹配海报与简介。'
              : '自动匹配已关闭，可手动立即同步。',
        }
      })()

      return (
        <div class="flex flex-col" data-ml-view={state} data-ml-phase={isScanning ? 'scanning' : state}>
          <div class="pt-4 pb-6">
            <div class={heroMeta.iconClass} aria-hidden="true">
              <Icon name={heroMeta.icon} size="lg" />
            </div>
            <h1 class="mt-3 mb-1.5 text-[23px] font-bold tracking-[-0.5px]">{heroMeta.title}</h1>
            <p class="ui-text-muted text-sm leading-relaxed">{heroMeta.description}</p>

            {isScanning && (
              <>
                <div
                  class="ml-progress-track"
                  role="progressbar"
                  aria-label="正在扫描网盘视频目录"
                  aria-valuemin={0}
                  aria-valuemax={totalHintVideos ?? undefined}
                  aria-valuenow={totalHintVideos !== undefined ? discoveredVideos : undefined}
                >
                  <b class="ml-progress-fill ml-progress-fill--indeterminate" />
                </div>
                <div class="ui-text-muted flex items-center justify-between text-xs">
                  <span data-ml-scan-count="">{scanCountText}</span>
                </div>
              </>
            )}

            {showProgress && (
              <>
                <div
                  class="ml-progress-track"
                  role="progressbar"
                  aria-label="视频处理进度"
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={processed}
                >
                  <b class="ml-progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div class="ui-text-muted flex items-center justify-between text-xs">
                  <span data-ml-progress-count="">{`已处理 ${formatCount(processed)} / ${formatCount(total)} 个视频`}</span>
                  <b class="text-base-content font-semibold" data-ml-progress-pct="">{`${pct}%`}</b>
                </div>
              </>
            )}

            {state === 'building' && !isScanning && (
              <>
                <Button
                  variant="soft"
                  class="mt-5 mb-2.5 h-11 w-full gap-2 rounded-xl font-semibold"
                  data-ml-pause-btn=""
                  disabled={actionPending.value}
                  onClick={handlePause}
                >
                  <Icon name={I.PAUSE} size="sm" aria-hidden="true" />
                  <span>暂停</span>
                </Button>
                {snap.totalKnown && (
                  <p class="ui-text-muted text-center text-[13px]">
                    暂停后台任务后，长廊仍会加载封面。
                  </p>
                )}
              </>
            )}

            {state === 'paused' && (
              <Button
                color="primary"
                variant="solid"
                class="mt-5 h-11 w-full gap-2 rounded-xl font-semibold"
                data-ml-resume-btn=""
                disabled={actionPending.value}
                onClick={handleResume}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                <span>继续</span>
              </Button>
            )}

            {state === 'error' && (
              <Button
                color="primary"
                variant="solid"
                class="mt-5 h-11 w-full rounded-xl font-semibold"
                data-ml-retry-btn=""
                disabled={actionPending.value}
                onClick={handleErrorAction}
              >
                {isFolderError ? '重新选择' : errorMeta.action}
              </Button>
            )}

            {state === 'ready' && isEmptyReady && (
              <Button
                variant="soft"
                class="mt-5 h-11 w-full rounded-xl font-semibold"
                data-ml-change-scope-btn=""
                onClick={() => {
                  syncDraftFromSnapshot()
                  mediaLibrary.setPanelView('scope')
                }}
              >
                更改范围
              </Button>
            )}

            {state === 'retrying' && (
              <p class="ui-text-muted mt-2.5 text-xs" data-ml-retrying-summary="">
                {`${countSummary} · ${formatCount(retrying)} 项等待自动重试`}
              </p>
            )}

            {state === 'ready' && !isEmptyReady && (
              <p class="ui-text-muted mt-2.5 text-xs" data-ml-ready-summary="">
                {countSummary}
              </p>
            )}

            {(state === 'ready' || state === 'retrying') && (
              <div class="mt-5 flex gap-2">
                <Button
                  variant="soft"
                  class="h-11 flex-1 rounded-xl font-semibold"
                  data-ml-sync-now-btn=""
                  disabled={actionPending.value}
                  onClick={() => void handleSyncNow()}
                >
                  <Icon name={I.RESTART} size="sm" aria-hidden="true" />
                  <span>立即同步</span>
                </Button>
                <Button
                  color="primary"
                  variant="solid"
                  class="h-11 flex-1 rounded-xl font-semibold"
                  data-ml-done-btn=""
                  onClick={() => mediaLibrary.closePanel()}
                >
                  完成
                </Button>
              </div>
            )}

            {issues.total > 0 && (
              <button
                type="button"
                class="ml-issue-strip"
                data-ml-issue-strip=""
                onClick={openPendingIssues}
              >
                <Icon name={I.MEDIA_LIBRARY_WARN} size="sm" aria-hidden="true" />
                <span class="min-w-0 flex-1 text-left">
                  {`${formatCount(issues.total)} 项待处理 · 人工处理 ${formatCount(issues.manual)} · 自动重试 ${formatCount(issues.automatic)}`}
                </span>
                <Icon name={I.RIGHT} size="xs" aria-hidden="true" />
              </button>
            )}
          </div>

          <div class="ml-group">
            <button
              type="button"
              class="ml-cell"
              data-ml-results-btn=""
              onClick={() => mediaLibrary.setPanelView('results')}
            >
              <Icon name={I.LIST} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">匹配记录</span>
              <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
            </button>
          </div>

          <div class="ml-group">
            <button
              type="button"
              class="ml-cell"
              data-ml-scope-btn=""
              onClick={() => {
                syncDraftFromSnapshot()
                mediaLibrary.setPanelView('scope')
              }}
            >
              <Icon name={I.FILE_FOLDER} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
              <span class="shrink-0">扫描范围</span>
              <span class="ui-text-muted ml-auto truncate text-[13px]">{formatScopeSummary(snap.scope)}</span>
              <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
            </button>

            <button
              ref={sourcesRowRef}
              type="button"
              class="ml-cell"
              data-ml-sources-btn=""
              onClick={openSources}
            >
              <Icon name={I.SETTINGS} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">影片来源</span>
              <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
            </button>
          </div>

          <p class="ui-text-muted mt-6 text-center text-xs leading-relaxed" data-ml-prefs-hint="">
            关闭或清空影库在
            {' '}
            <button
              type="button"
              class="text-primary cursor-pointer font-medium hover:underline"
              data-ml-prefs-link=""
              onClick={() => openPreferences(['library'])}
            >
              偏好设置 → 影库
            </button>
            。
          </p>
        </div>
      )
    }

    function renderScopeView() {
      const disabled = submitting.value || (draftMode.value === 'folders' && draftFolders.value.length === 0)
      return (
        <div class="flex flex-col" data-ml-view="scope">
          {renderScopeSelector()}
          <Button
            color="primary"
            variant="solid"
            class="mt-5 h-11 w-full rounded-xl font-semibold"
            disabled={disabled}
            loading={submitting.value}
            data-ml-apply-scope-btn=""
            onClick={handleApplyScope}
          >
            应用
          </Button>
          <button
            type="button"
            class="ui-text-muted hover:text-base-content mt-6 cursor-pointer self-center py-1 text-xs"
            data-ml-prefs-link=""
            onClick={() => openPreferences(['library'])}
          >
            偏好设置 → 影库
          </button>
        </div>
      )
    }

    return () => {
      if (!visible.value)
        return null
      const target = mediaLibrary.matchEditor

      const view = mediaLibrary.panelView
      return (
        <>
          <div
            class="ml-backdrop"
            aria-hidden="true"
            data-ml-backdrop=""
            onClick={handleBack}
          />
          <section
            id="app-media-library-panel"
            ref={panelRef}
            class="ml-panel"
            role={isModal.value ? 'dialog' : 'region'}
            aria-modal={isModal.value ? 'true' : undefined}
            aria-labelledby="app-media-library-panel-title"
            tabindex={-1}
            data-media-library-panel=""
            data-ml-modal={isModal.value ? 'true' : undefined}
          >
            <header class="ml-head">
              {(target || view !== 'home') && (
                <Button
                  variant="ghost"
                  shape="circle"
                  size="sm"
                  aria-label="返回"
                  data-ml-back-btn=""
                  onClick={handleBack}
                >
                  <Icon name={I.LEFT} size="md" aria-hidden="true" />
                </Button>
              )}
              <h2
                id="app-media-library-panel-title"
                ref={titleRef}
                class="text-[17px] font-semibold outline-none"
                tabindex={-1}
              >
                {target ? '更正匹配' : panelTitle.value}
              </h2>
              <div class="ml-auto">
                <Button
                  variant="ghost"
                  shape="circle"
                  size="sm"
                  aria-label="关闭面板"
                  data-ml-close-btn=""
                  onClick={() => mediaLibrary.closePanel()}
                >
                  <Icon name={I.CLOSE} size="md" aria-hidden="true" />
                </Button>
              </div>
            </header>

            {target && (
              <MatchEditor
                ref={editor}
                fileUid={target.fileUid}
                fileName={target.fileName}
                title={target.title}
                year={target.year}
                onSaved={() => mediaLibrary.matchEditor = undefined}
              />
            )}
            <div ref={bodyRef} class="ml-body" hidden={!!target} inert={target ? true : undefined}>
              {mediaLibrary.panelOpen && view === 'home' && (mediaLibrary.displayState === 'unopened'
                ? (enableBusy.value ? renderEnablingState() : renderFirstOnboarding())
                : renderActiveHome())}
              {view === 'scope' && renderScopeView()}
              {view === 'pick' && (
                <MediaLibraryFolderPicker
                  draft={draftFolders.value}
                  confirmLabel="完成"
                  onUpdateDraft={(next) => {
                    draftFolders.value = next
                    rememberDraft()
                  }}
                  onConfirm={handleFolderPickerConfirm}
                />
              )}
              {view === 'results' && <MediaLibraryAuditView />}
            </div>

            <span class="sr-only" role="status" aria-live="polite">{liveMessage.value}</span>
          </section>
        </>
      )
    }
  },
})

export default MediaLibraryPanel
