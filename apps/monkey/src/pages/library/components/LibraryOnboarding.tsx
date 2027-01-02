import type { DraftScopeFolder } from '@/components/MediaLibrary/MediaLibraryFolderPicker'
import type { LibraryScope } from '@/mediaLibrary'
import { Button, SegmentedControl } from '@115master/ui'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { MediaLibraryFolderPicker } from '@/components/MediaLibrary'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { closeLibraryOnboardingPreview } from '../state'

const SCOPE_OPTIONS = [
  { value: 'all' as const, label: '整个网盘' },
  { value: 'folders' as const, label: '仅选定目录' },
]

function formatScopeError(error: unknown): string {
  if (error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message))
    return error.message
  return '开启影库失败，请稍后重试'
}

function toScopeFolders(draft: readonly DraftScopeFolder[]) {
  return draft.map(({ cid, name, path, ancestorIds, pathSegments }) => ({
    cid,
    name,
    ...(path ? { path } : {}),
    ...(ancestorIds ? { ancestorIds } : {}),
    ...(pathSegments?.length ? { pathSegments } : {}),
  }))
}

export default defineComponent({
  name: 'LibraryOnboarding',

  props: {
    preview: {
      type: Boolean,
      default: false,
    },
  },

  setup(props) {
    const mediaLibrary = useMediaLibraryStore()
    const browsing = useBrowsingPreferences()

    const mode = ref<LibraryScope['mode']>(mediaLibrary.snapshot.scope.mode)
    const scopeSection = ref<HTMLElement>()
    const folders = ref<DraftScopeFolder[]>(mediaLibrary.snapshot.scope.folders.map(item => ({ ...item })))
    const starting = ref(false)
    const startError = ref('')

    function syncDraftFromSnapshot() {
      const scope = mediaLibrary.snapshot.scope
      mode.value = scope.mode
      folders.value = scope.folders.map(item => ({ ...item }))
    }

    watch(
      () => {
        const scope = mediaLibrary.snapshot.scope
        return `${scope.mode}:${scope.folders.map(folder => `${folder.cid}:${folder.name}`).join(',')}`
      },
      syncDraftFromSnapshot,
    )

    watch(() => props.preview, (preview) => {
      if (preview) {
        startError.value = ''
        syncDraftFromSnapshot()
      }
    })

    const scopeInvalid = computed(() => mode.value === 'folders' && folders.value.length === 0)
    const previewScopeSummary = computed(() => {
      const scope = mediaLibrary.snapshot.scope
      if (scope.mode === 'all')
        return '整个网盘'
      return `已选 ${scope.folders.length} 个目录`
    })

    function handleModeChange(next: 'all' | 'folders') {
      mode.value = next
      mediaLibrary.setScopeDraft(buildScope())
      startError.value = ''
      if (next === 'folders')
        void nextTick(() => scopeSection.value?.scrollIntoView?.({ block: 'start' }))
    }

    function buildScope(): LibraryScope {
      return mode.value === 'all'
        ? { mode: 'all', folders: [] }
        : { mode: 'folders', folders: toScopeFolders(folders.value) }
    }

    async function startLibrary() {
      if (starting.value || scopeInvalid.value)
        return
      starting.value = true
      startError.value = ''
      try {
        await mediaLibrary.enable(buildScope())
      }
      catch (error) {
        startError.value = formatScopeError(error)
      }
      finally {
        starting.value = false
      }
    }

    return () => (
      <div
        class="lib-onboarding"
        data-app-library-onboarding=""
        data-preview={props.preview ? 'true' : undefined}
      >
        <div class="lib-onb">
          <h1>选择扫描范围</h1>
          <p class="lib-onb-hint">影库会为视频匹配海报和简介，不会移动或重命名文件。</p>
          <div class="lib-onb-setup">
            {props.preview
              ? (
                  <div class="lib-onb-scope" data-app-lib-onb-scope="" data-readonly="true">
                    <p class="lib-onb-selected" data-app-lib-onb-scope-summary="">
                      {`当前范围：${previewScopeSummary.value}`}
                    </p>
                    <p class="lib-onb-hint" data-app-lib-onb-scope-hint="">
                      预览只展示当前范围，可在 偏好设置 → 影库 里修改。
                    </p>
                  </div>
                )
              : (
                  <div ref={scopeSection} class="lib-onb-scope" data-app-lib-onb-scope="">
                    <SegmentedControl
                      data-app-lib-onb-scope-choice=""
                      class="lib-onb-seg"
                      size="sm"
                      aria-label="扫描范围"
                      options={SCOPE_OPTIONS}
                      modelValue={mode.value}
                      onUpdate:modelValue={handleModeChange}
                    />
                    {mode.value === 'all'
                      ? (
                          <p class="lib-onb-hint" data-app-lib-onb-scope-hint="">
                            扫描网盘里的所有视频。可在偏好设置中修改范围。
                          </p>
                        )
                      : (
                          <>
                            <p
                              class="lib-onb-selected"
                              role="status"
                              data-app-lib-onb-selected=""
                            >
                              {folders.value.length ? `已选 ${folders.value.length} 个目录` : '至少选择一个目录，或改为整个网盘。'}
                            </p>
                            <div class="lib-onb-folder-picker">
                              <MediaLibraryFolderPicker
                                draft={folders.value}
                                hideConfirm
                                onUpdateDraft={(next) => {
                                  folders.value = next
                                  mediaLibrary.setScopeDraft(buildScope())
                                }}
                                onConfirm={() => {}}
                              />
                            </div>
                            <p class="lib-onb-hint" data-app-lib-onb-scope-hint="">
                              包含所选目录及其子目录。
                            </p>
                          </>
                        )}
                  </div>
                )}
          </div>

          <div class="lib-onb-actions">
            {props.preview
              ? (
                  <>
                    <Button
                      color="primary"
                      size="lg"
                      data-action="preview-return"
                      onClick={closeLibraryOnboardingPreview}
                    >
                      返回影库
                    </Button>
                    <span class="lib-onb-hint">引导预览不会改动影库状态。</span>
                  </>
                )
              : (
                  <>
                    <Button
                      color="primary"
                      size="lg"
                      data-action="onb-enable"
                      disabled={scopeInvalid.value || mediaLibrary.isAccountReady === false}
                      loading={starting.value}
                      onClick={() => void startLibrary()}
                    >
                      进入影库
                    </Button>
                    <span class="lib-onb-hint">
                      {browsing.autoMatchNewVideos.value
                        ? '进入后开始整理，以后自动检查新增视频。'
                        : '进入后开始整理，以后可在更多选项中更新影库。'}
                    </span>
                  </>
                )}
          </div>
          {!props.preview && startError.value && (
            <p class="lib-onb-error" role="alert" data-app-lib-onb-error="">
              {startError.value}
            </p>
          )}
        </div>
      </div>
    )
  },
})
