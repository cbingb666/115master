import type { DraftScopeFolder } from '@/components/MediaLibrary/MediaLibraryFolderPicker'
import type { LibraryScope } from '@/mediaLibrary'
import { Button, SegmentedControl } from '@115master/ui'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { MediaLibraryFolderPicker } from '@/components/MediaLibrary'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { I, Icon } from '@/icons'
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
          <div class="lib-onb-stage">
            <div class="lib-onb-copy">
              <div class="lib-onb-eyebrow">影库 · 第一次开启</div>
              <h1 aria-label="网盘里的视频，自动变成一座影库">
                <span>网盘里的视频，</span>
                <span>自动变成一座影库。</span>
              </h1>
              <ol class="lib-onb-steps">
                <li>
                  <span class="lib-onb-step-n">01</span>
                  <span>扫描网盘里的视频</span>
                </li>
                <li>
                  <span class="lib-onb-step-n">02</span>
                  <span>匹配海报、评分与简介</span>
                </li>
                <li>
                  <span class="lib-onb-step-n">03</span>
                  <span>在影库里看到它们</span>
                </li>
              </ol>
              <p class="lib-onb-note">
                <Icon name={I.FILE_INFO} size="sm" aria-hidden="true" />
                <span>只读取文件，不移动、不重命名。</span>
              </p>
            </div>
            <div class="lib-onb-art" aria-hidden="true">
              <div class="lib-onb-fan lib-onb-fan--1">
                <svg viewBox="0 0 166 250" preserveAspectRatio="xMidYMid slice">
                  <defs>
                    <linearGradient id="lib-onb-fan-bg-1" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stop-color="#5b7cff" />
                      <stop offset="0.42" stop-color="#25388f" />
                      <stop offset="1" stop-color="#090d1b" />
                    </linearGradient>
                    <radialGradient id="lib-onb-fan-glow-1" cx="0.34" cy="0.72" r="0.55">
                      <stop offset="0" stop-color="#ffb36b" stop-opacity="0.9" />
                      <stop offset="1" stop-color="#ff8a3d" stop-opacity="0" />
                    </radialGradient>
                  </defs>
                  <rect width="166" height="250" fill="url(#lib-onb-fan-bg-1)" />
                  <rect width="166" height="250" fill="url(#lib-onb-fan-glow-1)" />
                  <path d="M-20 154 C38 96 102 136 190 34" fill="none" stroke="#8ce8ff" stroke-width="13" stroke-linecap="round" opacity="0.52" />
                  <path d="M-20 182 C50 130 112 160 190 74" fill="none" stroke="#ffc17e" stroke-width="9" stroke-linecap="round" opacity="0.72" />
                  <path d="M-20 118 C46 62 114 102 190 4" fill="none" stroke="#b4c3ff" stroke-width="5" stroke-linecap="round" opacity="0.4" />
                  <circle cx="122" cy="42" r="2" fill="#fff" opacity="0.85" />
                  <circle cx="38" cy="44" r="1.4" fill="#fff" opacity="0.7" />
                  <circle cx="142" cy="112" r="1.2" fill="#fff" opacity="0.65" />
                </svg>
              </div>
              <div class="lib-onb-fan lib-onb-fan--2">
                <svg viewBox="0 0 166 250" preserveAspectRatio="xMidYMid slice">
                  <defs>
                    <linearGradient id="lib-onb-fan-bg-2" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stop-color="#07141c" />
                      <stop offset="0.55" stop-color="#0a2230" />
                      <stop offset="1" stop-color="#04070e" />
                    </linearGradient>
                    <radialGradient id="lib-onb-fan-planet-2" cx="0.42" cy="0.38" r="0.72">
                      <stop offset="0" stop-color="#c2f5c4" />
                      <stop offset="0.26" stop-color="#5fc286" />
                      <stop offset="0.64" stop-color="#1e6458" />
                      <stop offset="1" stop-color="#08202c" />
                    </radialGradient>
                  </defs>
                  <rect width="166" height="250" fill="url(#lib-onb-fan-bg-2)" />
                  <circle cx="84" cy="122" r="67" fill="url(#lib-onb-fan-planet-2)" />
                  <path d="M36 96 C58 110 102 108 130 86" fill="none" stroke="#d8ffe0" stroke-width="7" stroke-linecap="round" opacity="0.34" />
                  <path d="M28 138 C58 156 110 154 142 124" fill="none" stroke="#0a1b25" stroke-width="9" stroke-linecap="round" opacity="0.45" />
                  <path d="M44 166 C72 180 108 178 134 162" fill="none" stroke="#84dca5" stroke-width="4" stroke-linecap="round" opacity="0.4" />
                  <circle cx="30" cy="42" r="1.4" fill="#fff" opacity="0.7" />
                  <circle cx="132" cy="34" r="1.6" fill="#fff" opacity="0.78" />
                  <circle cx="142" cy="198" r="1.2" fill="#fff" opacity="0.55" />
                </svg>
              </div>
              <div class="lib-onb-fan lib-onb-fan--3">
                <svg viewBox="0 0 166 250" preserveAspectRatio="xMidYMid slice">
                  <defs>
                    <linearGradient id="lib-onb-fan-bg-3" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stop-color="#1a1322" />
                      <stop offset="0.6" stop-color="#2e1d27" />
                      <stop offset="1" stop-color="#090910" />
                    </linearGradient>
                    <radialGradient id="lib-onb-fan-sun-3" cx="0.5" cy="0.5" r="0.5">
                      <stop offset="0" stop-color="#fff4d2" />
                      <stop offset="0.28" stop-color="#ffbf74" />
                      <stop offset="0.68" stop-color="#e37245" stop-opacity="0.65" />
                      <stop offset="1" stop-color="#e37245" stop-opacity="0" />
                    </radialGradient>
                  </defs>
                  <rect width="166" height="250" fill="url(#lib-onb-fan-bg-3)" />
                  <circle cx="54" cy="156" r="62" fill="url(#lib-onb-fan-sun-3)" />
                  <circle cx="88" cy="286" r="172" fill="#1b131b" stroke="#ffb571" stroke-opacity="0.55" stroke-width="3" />
                  <circle cx="88" cy="286" r="154" fill="none" stroke="#ffcf9d" stroke-opacity="0.22" stroke-width="2" />
                  <circle cx="130" cy="54" r="1.4" fill="#fff" opacity="0.65" />
                  <circle cx="36" cy="70" r="1.1" fill="#fff" opacity="0.5" />
                </svg>
              </div>
            </div>
          </div>

          <div class="lib-onb-setup">
            {props.preview
              ? (
                  <div class="lib-onb-scope" data-app-lib-onb-scope="" data-readonly="true">
                    <div class="lib-onb-label">扫描范围</div>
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
                    <div class="lib-onb-label">扫描范围</div>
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
                            网盘里现有的和以后新增的视频。可在 偏好设置 → 影库 里修改。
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
                              只扫描选中的目录。可在 偏好设置 → 影库 里修改。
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
                      {mode.value === 'all' ? '开启影库并扫描整个网盘' : scopeInvalid.value ? '请选择扫描目录' : `开启影库并扫描 ${folders.value.length} 个目录`}
                    </Button>
                    <span class="lib-onb-hint">
                      {browsing.autoMatchNewVideos.value
                        ? '后台扫描并自动匹配，可在扫描与匹配中暂停。'
                        : '开启后扫描网盘；自动匹配已关闭，可在扫描与匹配中手动同步。'}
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
