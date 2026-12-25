import type { FieldRowSlotProps } from '@115master/ui'
import type { PropType } from 'vue'
import type { DraftScopeFolder } from '@/components/MediaLibrary/MediaLibraryFolderPicker'
import type { LibraryScope } from '@/mediaLibrary'
import { MEDIA_CATEGORY_LABELS, SCRAPABLE_MEDIA_CATEGORIES } from '@115master/movie-source'
import { Button, Dialog, FieldGroup, FieldRow, SegmentedControl, Switch, useToast } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, ref, Teleport, watch } from 'vue'
import { useRouter } from 'vue-router'
import { MediaLibraryFolderPicker } from '@/components/MediaLibrary'
import {
  closeLibraryScopeSubpage,
  closePreferencesDialog,
  openLibraryScopeSubpage,
  selectPreferenceSection,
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

export default defineComponent({
  name: 'LibraryPreferences',

  props: {
    onOpenSources: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
  },

  setup(props) {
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

    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const pendingCount = computed(() => mediaLibrary.snapshot.counts.unmatched + mediaLibrary.snapshot.counts.failed)
    const scopeSummary = computed(() => {
      const scope = mediaLibrary.snapshot.scope
      if (scope.mode === 'all' || scope.folders.length === 0)
        return '整个网盘'
      return `已选 ${scope.folders.length} 个目录`
    })
    const scopeInvalid = computed(() => scopeMode.value === 'folders' && draftFolders.value.length === 0)

    const availableNames = computed(() => new Set(gallery.available.map(site => site.name)))
    const sourceSummary = computed(() => SCRAPABLE_MEDIA_CATEGORIES.map((category) => {
      const count = gallery.categoryEnabled[category].filter(id => availableNames.value.has(id)).length
      return `${MEDIA_CATEGORY_LABELS[category]} ${count}`
    }).join(' · '))
    const nfoEnabled = computed(() => gallery.permission.preferences.nfo)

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
      openLibraryScopeSubpage()
    }

    function cancelScope() {
      closeLibraryScopeSubpage()
    }

    function saveScope() {
      if (busy.value || scopeInvalid.value)
        return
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
      closeLibraryScopeSubpage()
      toast.success('扫描范围已保存')
      void mediaLibrary.updateScope(next).catch(() => {
        toast.error('更新扫描范围失败，请稍后重试')
      })
    }

    function handleAutoMatch(checked: boolean) {
      browsing.autoMatchNewVideos.value = checked
      toast.success(checked ? '已开启自动匹配新视频' : '已关闭自动匹配新视频')
    }

    function goSources() {
      if (props.onOpenSources)
        props.onOpenSources()
      else
        selectPreferenceSection(['sources'])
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
        await router.push({ name: 'library' }).catch(() => {})
      }
      catch {
        toast.error('关闭影库失败，请重试')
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
      catch {
        toast.error('清空影库数据失败，请重试')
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
              onClick={saveScope}
            >
              保存范围
            </Button>
          </div>
          <p class="ui-text-muted m-0 text-xs leading-relaxed">
            修改范围不会删除已匹配的影片；下次同步会按新范围补充或停止扫描。
          </p>
        </div>
      )
    }

    function renderOverview() {
      return (
        <>
          <FieldGroup title="扫描" label="扫描">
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
              description="新加入网盘的视频在后台自动匹配，可随时暂停。"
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
              description="重新看一遍第一次开启影库时会看到的说明与范围选择。"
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
          </FieldGroup>

          <FieldGroup title="影片来源" label="影片来源">
            <FieldRow
              label="影片来源"
              htmlFor={false}
              description={`影库和播放页共用；优先读取本地 NFO ${nfoEnabled.value ? '已开启' : '已关闭'}。`}
            >
              {() => (
                <div class="flex shrink-0 items-center gap-2">
                  <span class="ui-text-muted text-xs whitespace-nowrap" data-pref-library-source-summary="">
                    {sourceSummary.value}
                  </span>
                  <Button
                    size="xs"
                    variant="soft"
                    data-action="pref-goto-sources"
                    onClick={goSources}
                  >
                    调整来源
                  </Button>
                </div>
              )}
            </FieldRow>
          </FieldGroup>

          <FieldGroup
            title="关闭与清空"
            label="关闭与清空"
            v-slots={{
              default: () => (
                <>
                  <FieldRow
                    label="关闭影库"
                    htmlFor={false}
                    description="隐藏影库入口并停止扫描。已匹配的影片、海报和扫描范围都保留。"
                  >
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
                      {`当前有 ${pendingCount.value} 项待处理，位于 影库 → 扫描与匹配 → 匹配记录。`}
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
                      影库入口会暂时隐藏，后台扫描停止。下面这些都会保留，随时可以重新开启。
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
