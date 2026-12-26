import type { FieldRowSlotProps } from '@115master/ui'
import type { DraftScopeFolder } from '@/components/MediaLibrary/MediaLibraryFolderPicker'
import type { LibraryScope } from '@/mediaLibrary'
import { SCRAPABLE_MEDIA_CATEGORIES } from '@115master/movie-source'
import { ActionRow, Button, Dialog, FieldGroup, FieldRow, SegmentedControl, Switch, useToast } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, ref, Teleport, watch } from 'vue'
import { useRouter } from 'vue-router'
import { MediaLibraryFolderPicker } from '@/components/MediaLibrary'
import {
  closeLibraryScopeSubpage,
  closePreferencesDialog,
  openLibraryScopeSubpage,
  useLibraryScopeSubpage,
} from '@/components/Preferences/dialog'
import { useGallerySettings } from '@/gallery/preferences'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import {
  closeLibraryOnboardingPreview,
  libraryUi,
  openLibraryOnboardingPreview,
} from '@/pages/library/state'

const SCOPE_OPTIONS = [
  { value: 'all' as const, label: '整个网盘' },
  { value: 'folders' as const, label: '仅选定目录' },
]

type ConfirmKind = 'disable' | 'clear' | null

function formatLibraryError(error: unknown, fallback: string): string {
  if (error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message))
    return error.message
  return fallback
}

export default defineComponent({
  name: 'LibraryPreferences',

  emits: {
    openSources: (_event: MouseEvent) => true,
  },

  setup(_, { emit }) {
    if (!getActivePinia())
      return () => null

    const mediaLibrary = useMediaLibraryStore()
    const gallery = useGallerySettings()
    const browsing = useBrowsingPreferences()
    const toast = useToast()
    const router = useRouter()

    const scopeSubpage = useLibraryScopeSubpage()
    const desktop = useMediaQuery('(min-width: 640px)')
    const scopeTitleRef = ref<HTMLElement | null>(null)
    const scopeOpenBtnRef = ref<{ $el?: unknown } | null>(null)
    const scopeMode = ref<LibraryScope['mode']>(mediaLibrary.snapshot.scope.mode)
    const draftFolders = ref<DraftScopeFolder[]>(mediaLibrary.snapshot.scope.folders.map(item => ({ ...item })))
    const confirm = ref<ConfirmKind>(null)
    const busy = ref(false)
    const scopeSaveError = ref('')

    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const libraryError = computed(() => mediaLibrary.snapshot.error)
    const pendingCount = computed(() => mediaLibrary.snapshot.counts.unmatched + mediaLibrary.snapshot.counts.failed)
    const scopeSummary = computed(() => {
      const scope = mediaLibrary.snapshot.scope
      if (scope.mode === 'all' || scope.folders.length === 0)
        return '整个网盘'
      return `已选 ${scope.folders.length} 个目录`
    })
    const scopeInvalid = computed(() => scopeMode.value === 'folders' && draftFolders.value.length === 0)

    const sourceSummary = computed(() => {
      const enabledSources = new Set(SCRAPABLE_MEDIA_CATEGORIES.flatMap(category => gallery.categoryEnabled[category]))
      const onlineCount = gallery.available.filter(site => enabledSources.has(site.name)).length
      return [
        gallery.permission.preferences.nfo ? '本地 NFO 优先' : 'NFO 已关',
        onlineCount ? `${onlineCount} 个在线来源` : '未启用在线来源',
        browsing.showPlayerMovieInfo.value ? '播放页显示信息' : '播放页隐藏信息',
      ].join(' · ')
    })

    const recordCount = computed(() => {
      const counts = mediaLibrary.snapshot.counts
      return counts.presentFiles || counts.matched + counts.unmatched + counts.failed
    })

    function syncScopeDraft() {
      const scope = mediaLibrary.snapshot.scope
      scopeMode.value = scope.mode
      draftFolders.value = scope.folders.map(item => ({ ...item }))
    }

    async function focusScopeOpenButton() {
      await nextTick()
      await nextTick()
      const element = scopeOpenBtnRef.value?.$el
      if (element instanceof HTMLElement)
        element.focus({ preventScroll: true })
    }

    async function focusScopeTitle() {
      await nextTick()
      await nextTick()
      scopeTitleRef.value?.focus({ preventScroll: true })
    }

    watch(scopeSubpage, (open, wasOpen) => {
      if (open)
        void focusScopeTitle()
      else if (wasOpen)
        void focusScopeOpenButton()
    }, { immediate: true })

    function openScopeSubpage() {
      syncScopeDraft()
      scopeSaveError.value = ''
      openLibraryScopeSubpage()
    }

    function cancelScope() {
      scopeSaveError.value = ''
      closeLibraryScopeSubpage()
    }

    async function saveScope() {
      if (busy.value || scopeInvalid.value)
        return
      busy.value = true
      scopeSaveError.value = ''
      const next: LibraryScope = scopeMode.value === 'all'
        ? { mode: 'all', folders: [] }
        : {
            mode: 'folders',
            folders: draftFolders.value.map(({ cid, name, path, ancestorIds, pathSegments }) => ({
              cid,
              name,
              ...(path ? { path } : {}),
              ...(ancestorIds ? { ancestorIds } : {}),
              ...(pathSegments?.length ? { pathSegments } : {}),
            })),
          }
      try {
        await mediaLibrary.updateScope(next)
        closeLibraryScopeSubpage()
        toast.success('扫描范围已保存')
      }
      catch (error) {
        const message = formatLibraryError(error, '更新扫描范围失败，请稍后重试')
        scopeSaveError.value = message
        toast.error(message)
      }
      finally {
        busy.value = false
      }
    }

    async function retryLibraryError() {
      if (busy.value)
        return
      const error = mediaLibrary.snapshot.error
      if (!error)
        return
      if (error.kind === 'folder_unavailable') {
        openScopeSubpage()
        return
      }
      busy.value = true
      try {
        await mediaLibrary.updateScope(mediaLibrary.snapshot.scope)
        toast.success('已重新开始扫描')
      }
      catch (cause) {
        toast.error(formatLibraryError(cause, '重试失败，请稍后重试'))
      }
      finally {
        busy.value = false
      }
    }

    function handleAutoMatch(checked: boolean) {
      const snapshot = mediaLibrary.snapshot
      const inProgress = snapshot.enabled && (
        snapshot.syncing
        || snapshot.indexPhase === 'scanning_full'
        || snapshot.indexPhase === 'syncing_incremental'
        || mediaLibrary.displayState === 'building'
      )
      browsing.autoMatchNewVideos.value = checked
      if (checked)
        toast.success('已开启自动匹配新视频')
      else
        toast.success(inProgress ? '已关闭自动匹配新视频，当前任务会继续' : '已关闭自动匹配新视频')
    }

    function replayOnboarding() {
      if (!enabled.value)
        return
      closePreferencesDialog()
      mediaLibrary.closePanel()
      libraryUi.immersive = false
      openLibraryOnboardingPreview()
      void router.push({ name: 'library' }).catch(() => {})
    }

    function cancelConfirm() {
      if (busy.value)
        return
      confirm.value = null
    }

    async function enableLibrary() {
      try {
        await mediaLibrary.enable()
      }
      catch (error) {
        toast.error(formatLibraryError(error, '开启影库失败，请稍后重试'))
      }
    }

    async function confirmDisable() {
      if (busy.value)
        return
      busy.value = true
      try {
        await mediaLibrary.disable()
        closeLibraryOnboardingPreview()
        mediaLibrary.closePanel()
        libraryUi.immersive = false
        confirm.value = null
        closePreferencesDialog()
        toast.success('影库已关闭，数据保留')
        if (router.currentRoute.value.name === 'library' || router.currentRoute.value.name === 'library-film')
          await router.push({ name: 'drive', params: { cid: '' } }).catch(() => {})
      }
      catch (error) {
        toast.error(formatLibraryError(error, '关闭影库失败，请重试'))
      }
      finally {
        busy.value = false
      }
    }

    async function confirmClear() {
      if (busy.value)
        return
      busy.value = true
      try {
        await mediaLibrary.clearLibraryData()
        closeLibraryOnboardingPreview()
        mediaLibrary.closePanel()
        libraryUi.immersive = false
        confirm.value = null
        closePreferencesDialog()
        toast.success('影库数据已清空，网盘文件未受影响')
        await router.push({ name: 'library' }).catch(() => {})
      }
      catch (error) {
        toast.error(formatLibraryError(error, '清空影库数据失败，请重试'))
      }
      finally {
        busy.value = false
      }
    }

    function renderScopeSubpage() {
      return (
        <div class="flex flex-col gap-5" data-pref-library-scope="">
          <div class="flex flex-col gap-2">
            {desktop.value && (
              <button
                type="button"
                class="ui-text-muted hover:text-base-content inline-flex w-fit cursor-pointer items-center gap-1 rounded-lg py-1 text-sm"
                data-action="pref-scope-back"
                onClick={cancelScope}
              >
                <Icon name={I.LEFT} size="sm" aria-hidden="true" />
                <span>影库</span>
              </button>
            )}
            <h2
              ref={scopeTitleRef}
              class="text-base-content m-0 text-xl font-bold tracking-tight outline-none"
              data-pref-scope-title=""
              tabindex={-1}
            >
              扫描范围
            </h2>
            <p class="ui-text-muted m-0 text-sm leading-relaxed">
              选择影库要扫描的网盘目录。没选的目录不会出现在影库里，也不会发起匹配请求。
            </p>
          </div>

          <FieldGroup title="范围" label="扫描范围">
            <div class="flex flex-col gap-2 py-3">
              <SegmentedControl
                data-pref-scope-mode=""
                class="w-full"
                size="sm"
                aria-label="扫描范围"
                options={SCOPE_OPTIONS}
                modelValue={scopeMode.value}
                onUpdate:modelValue={value => scopeMode.value = value}
              />
              <p class="ui-text-muted text-xs leading-relaxed">
                {scopeMode.value === 'all'
                  ? '自动包含网盘里现有的视频，以及之后新增的视频。'
                  : '只扫描下面勾选的目录。'}
              </p>
            </div>
          </FieldGroup>

          {scopeMode.value === 'folders' && (
            <FieldGroup title="目录" label="扫描目录">
              <div class="flex flex-col gap-2 py-3">
                {scopeInvalid.value && (
                  <p class="text-warning m-0 text-xs" data-pref-scope-hint="">至少选择一个目录，或改为整个网盘。</p>
                )}
                <MediaLibraryFolderPicker
                  draft={draftFolders.value}
                  hideConfirm
                  onUpdateDraft={next => draftFolders.value = next}
                  onConfirm={() => {}}
                />
              </div>
            </FieldGroup>
          )}

          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              data-action="pref-scope-cancel"
              disabled={busy.value}
              onClick={cancelScope}
            >
              取消
            </Button>
            <Button
              color="primary"
              variant="solid"
              size="sm"
              data-action="pref-scope-save"
              disabled={scopeInvalid.value || busy.value}
              loading={busy.value}
              onClick={() => void saveScope()}
            >
              {scopeSaveError.value ? '重试保存' : '保存范围'}
            </Button>
          </div>
          {scopeSaveError.value && (
            <p class="text-error m-0 text-xs leading-relaxed" role="alert" data-pref-scope-error="">
              {scopeSaveError.value}
            </p>
          )}
          <p class="ui-text-muted m-0 text-xs leading-relaxed">
            修改范围会立即按新范围重新扫描，不会删除已匹配的影片。
          </p>
        </div>
      )
    }

    function renderOverview() {
      return (
        <>
          {libraryError.value && (
            <div
              class="border-error/25 bg-error/8 flex items-start gap-3 rounded-xl border px-3.5 py-3 text-xs leading-relaxed"
              role="alert"
              data-pref-library-error=""
            >
              <span class="min-w-0 flex-1">{libraryError.value.message}</span>
              <Button
                size="xs"
                variant="soft"
                data-action="pref-library-error-retry"
                disabled={busy.value}
                loading={busy.value}
                onClick={() => void retryLibraryError()}
              >
                {libraryError.value.kind === 'folder_unavailable' ? '调整范围' : '重试'}
              </Button>
            </div>
          )}
          <FieldGroup title="扫描" label="扫描">
            {{
              actions: enabled.value ? undefined : () => <span class="ui-text-muted text-xs">影库已关闭</span>,
              default: () => (
                <>
                  <FieldRow label="扫描范围" htmlFor={false} description="决定扫描网盘里的哪些目录。">
                    {() => (
                      <div class="flex shrink-0 items-center gap-2">
                        <span class="ui-text-muted text-xs whitespace-nowrap" data-pref-library-scope-summary="">
                          {scopeSummary.value}
                        </span>
                        <Button
                          ref={scopeOpenBtnRef}
                          size="xs"
                          variant="soft"
                          data-action="pref-scope-open"
                          onClick={openScopeSubpage}
                        >
                          调整
                        </Button>
                      </div>
                    )}
                  </FieldRow>
                  <FieldRow
                    label="自动匹配新视频"
                    htmlFor="pref-library-auto-match"
                    description={enabled.value
                      ? '新加入网盘的视频会自动匹配；关闭后仍可手动同步。'
                      : '重新开启影库后生效。'}
                  >
                    {({ id }: FieldRowSlotProps) => (
                      <Switch
                        id={id}
                        size="sm"
                        data-pref-auto-match=""
                        modelValue={browsing.autoMatchNewVideos.value}
                        onUpdate:modelValue={handleAutoMatch}
                      />
                    )}
                  </FieldRow>
                  <FieldRow
                    label="开启引导"
                    htmlFor={false}
                    description="重新看一遍第一次开启影库时会看到的说明与当前扫描范围。"
                  >
                    {() => (
                      <Button
                        size="xs"
                        variant="soft"
                        data-action="replay-onboarding"
                        disabled={!enabled.value}
                        onClick={replayOnboarding}
                      >
                        重新查看
                      </Button>
                    )}
                  </FieldRow>
                </>
              ),
            }}
          </FieldGroup>

          <FieldGroup>
            <ActionRow
              label="影片来源"
              description={sourceSummary.value}
              data-action="pref-goto-sources"
              onClick={event => emit('openSources', event)}
            >
              {{ trailing: () => <span class="text-primary text-xs">管理</span> }}
            </ActionRow>
          </FieldGroup>

          <FieldGroup
            title="影库数据"
            label="影库数据"
            v-slots={{
              default: () => (
                <>
                  {enabled.value
                    ? (
                        <FieldRow label="关闭影库" htmlFor={false} description="停止扫描与匹配，保留影库数据和设置。">
                          {() => (
                            <Button
                              size="xs"
                              variant="outline"
                              data-action="open-library-disable-modal"
                              onClick={() => confirm.value = 'disable'}
                            >
                              关闭
                            </Button>
                          )}
                        </FieldRow>
                      )
                    : (
                        <FieldRow label="开启影库" htmlFor={false} description="按当前范围继续扫描和匹配。">
                          {() => (
                            <Button
                              size="xs"
                              color="primary"
                              variant="solid"
                              disabled={!mediaLibrary.snapshot.uid || busy.value}
                              loading={mediaLibrary.enabling}
                              onClick={enableLibrary}
                            >
                              开启
                            </Button>
                          )}
                        </FieldRow>
                      )}
                  <FieldRow
                    label="清空影库数据"
                    htmlFor={false}
                    description="删除本机的匹配记录、海报与简介缓存。网盘里的视频、字幕和标签都不受影响。"
                  >
                    {() => (
                      <Button
                        size="xs"
                        color="error"
                        variant="solid"
                        data-action="open-library-clear-modal"
                        onClick={() => confirm.value = 'clear'}
                      >
                        清空
                      </Button>
                    )}
                  </FieldRow>
                </>
              ),
              footer: () => pendingCount.value > 0
                ? (
                    <p class="ui-text-muted px-1 pt-2 text-xs" data-pref-library-pending="">
                      {enabled.value
                        ? `当前有 ${pendingCount.value} 项待处理，位于 影库 → 扫描与匹配 → 匹配记录。`
                        : `当前有 ${pendingCount.value} 项待处理，重新开启影库后可处理。`}
                    </p>
                  )
                : undefined,
            }}
          />

          <Teleport to="body">
            <Dialog
              open={confirm.value === 'disable'}
              size="sm"
              title="关闭影库？"
              onUpdate:open={(open: boolean) => {
                if (!open)
                  cancelConfirm()
              }}
            >
              {{
                default: () => (
                  <div class="flex flex-col gap-3 text-sm" data-pref-confirm-body="disable">
                    <p class="ui-text-muted m-0 leading-relaxed">
                      后台扫描与匹配会停止。影库入口保留，下面这些都会保留，随时可以重新开启。
                    </p>
                    <div class="border-base-content/10 bg-base-200/60 rounded-xl border px-3 py-2.5 text-xs leading-relaxed">
                      <p class="m-0">
                        <b class="text-base-content">保留</b>
                        {' 已匹配的影片与海报 · 扫描范围 · 影片来源设置'}
                      </p>
                      <p class="m-0">
                        <b class="text-base-content">停止</b>
                        {' 新视频的后台匹配'}
                      </p>
                    </div>
                  </div>
                ),
                actions: () => (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      data-action="pref-modal-cancel"
                      disabled={busy.value}
                      onClick={cancelConfirm}
                    >
                      取消
                    </Button>
                    <Button
                      color="error"
                      variant="solid"
                      size="sm"
                      data-action="pref-modal-confirm"
                      loading={busy.value}
                      onClick={() => void confirmDisable()}
                    >
                      关闭影库
                    </Button>
                  </>
                ),
              }}
            </Dialog>

            <Dialog
              open={confirm.value === 'clear'}
              size="sm"
              title="清空影库数据？"
              onUpdate:open={(open: boolean) => {
                if (!open)
                  cancelConfirm()
              }}
            >
              {{
                default: () => (
                  <div class="flex flex-col gap-3 text-sm" data-pref-confirm-body="clear">
                    <p class="ui-text-muted m-0 leading-relaxed">
                      这会删除本机的匹配记录、海报与简介缓存，影库回到未开启状态。网盘里的视频、字幕和标签都不会被修改。
                    </p>
                    <div class="border-base-content/10 bg-base-200/60 rounded-xl border px-3 py-2.5 text-xs leading-relaxed">
                      <p class="m-0">
                        <b class="text-base-content">删除</b>
                        {` 匹配记录 ${recordCount.value} 条 · 海报与简介缓存 · 扫描范围设置为默认`}
                      </p>
                      <p class="m-0">
                        <b class="text-base-content">不受影响</b>
                        {' 115 网盘里的视频与字幕文件'}
                      </p>
                    </div>
                  </div>
                ),
                actions: () => (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      data-action="pref-modal-cancel"
                      disabled={busy.value}
                      onClick={cancelConfirm}
                    >
                      取消
                    </Button>
                    <Button
                      color="error"
                      variant="solid"
                      size="sm"
                      data-action="pref-modal-confirm"
                      loading={busy.value}
                      onClick={() => void confirmClear()}
                    >
                      清空并关闭影库
                    </Button>
                  </>
                ),
              }}
            </Dialog>
          </Teleport>
        </>
      )
    }

    return () => (
      <div class="flex flex-col gap-7" data-pref-library="">
        {scopeSubpage.value ? renderScopeSubpage() : renderOverview()}
      </div>
    )
  },
})
