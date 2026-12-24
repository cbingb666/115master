import type { DraftScopeFolder } from '@/components/MediaLibrary/MediaLibraryFolderPicker'
import type { LibraryScope } from '@/mediaLibrary'
import {
  getMovieSourceMeta,
  MEDIA_CATEGORY_LABELS,
  SCRAPABLE_MEDIA_CATEGORIES,
} from '@115master/movie-source'
import { Button, SegmentedControl } from '@115master/ui'
import { computed, defineComponent, ref, watch } from 'vue'
import { MediaLibraryFolderPicker } from '@/components/MediaLibrary'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { useGallerySettings } from '@/gallery/preferences'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { closeLibraryOnboardingPreview } from '../state'

const SCOPE_OPTIONS = [
  { value: 'all' as const, label: '整个网盘' },
  { value: 'folders' as const, label: '仅选定目录' },
]

const MINI_CARDS = [
  { key: 'movie', title: '电影', progress: 0, variant: 'a' },
  { key: 'tv', title: '剧集', progress: 42, variant: 'b' },
  { key: 'anime', title: '动画', progress: 63, variant: 'c' },
] as const

function formatScopeError(error: unknown): string {
  if (error instanceof Error && /[\u4E00-\u9FFF]/.test(error.message))
    return error.message
  return '开启影库失败，请稍后重试'
}

function toScopeFolders(draft: readonly DraftScopeFolder[]) {
  return draft.map(({ cid, name, path }) => ({ cid, name, ...(path ? { path } : {}) }))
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
    const gallery = useGallerySettings()
    const openPreferences = usePreferencesDialog()

    const mode = ref<LibraryScope['mode']>(mediaLibrary.snapshot.scope.mode)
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

    const availableNames = computed(() => new Set(gallery.available.map(site => site.name)))
    const sourceChains = computed(() => SCRAPABLE_MEDIA_CATEGORIES.map((category) => {
      const names = gallery.categoryEnabled[category]
        .filter(id => availableNames.value.has(id))
        .map(id => getMovieSourceMeta(id).name)
      return {
        category,
        label: MEDIA_CATEGORY_LABELS[category],
        names,
      }
    }))

    const scopeInvalid = computed(() => mode.value === 'folders' && folders.value.length === 0)

    function handleModeChange(next: 'all' | 'folders') {
      mode.value = next
      startError.value = ''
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
      mediaLibrary.openPanel('home')
      try {
        await mediaLibrary.enable(buildScope())
      }
      catch (error) {
        mediaLibrary.closePanel()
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
        <section class="lib-onb-hero">
          <div class="lib-onb-hero__bg" aria-hidden="true" />
          <div class="lib-onb-hero__shade" aria-hidden="true" />
          <div class="lib-onb-copy">
            <span class="lib-onb-kicker">115MASTER 影库 · 开场</span>
            <h1>
              <span>把网盘里的视频，</span>
              <span>整理成一座影库</span>
            </h1>
            <p>扫描网盘视频，自动匹配海报、评分与简介。文件仍在 115 网盘，播放与定位都回到原文件。</p>
          </div>
          <div class="lib-onb-preview" aria-hidden="true">
            {MINI_CARDS.map(card => (
              <div key={card.key} class="lib-onb-mini">
                <span class={`lib-onb-mini__art lib-onb-mini__art--${card.variant}`}>
                  <i style={{ width: `${card.progress}%` }} />
                </span>
                <b>{card.title}</b>
              </div>
            ))}
          </div>
        </section>

        {props.preview && (
          <div class="lib-onb-preview-note" data-app-lib-preview-note="" role="status">
            <Icon name={I.TOAST_INFO} size="sm" aria-hidden="true" />
            <span>这是开启引导的预览。影库当前已开启，这里只展示第一次开启时会看到的内容。</span>
          </div>
        )}

        <div class="lib-onb-grid">
          <section class="lib-onb-card" data-app-lib-onb-scope="">
            <h2>扫描范围</h2>
            <SegmentedControl
              data-app-lib-onb-scope-choice=""
              class="w-full"
              size="sm"
              aria-label="扫描范围"
              options={SCOPE_OPTIONS}
              modelValue={mode.value}
              onUpdate:modelValue={handleModeChange}
            />
            {mode.value === 'all'
              ? (
                  <p class="lib-onb-note" data-app-lib-onb-scope-hint="">
                    自动包含网盘里现有的视频，以及之后新增的视频。不用再回来改。
                  </p>
                )
              : (
                  <div class="mt-3 flex flex-col gap-2">
                    <p
                      class={['text-xs leading-relaxed', folders.value.length ? 'ui-text-muted' : 'text-warning']}
                      data-app-lib-onb-selected=""
                    >
                      {folders.value.length ? `已选 ${folders.value.length} 个目录` : '至少选择一个目录，或改为整个网盘。'}
                    </p>
                    <MediaLibraryFolderPicker
                      draft={folders.value}
                      hideConfirm
                      onUpdateDraft={next => folders.value = next}
                      onConfirm={() => {}}
                    />
                  </div>
                )}
            <p class="lib-onb-note">只扫描视频文件；字幕、图片与 NFO 随影片一起识别。之后可在 偏好设置 → 影库 调整。</p>
          </section>

          <section class="lib-onb-card" data-app-lib-onb-points="">
            <h2>开始前知道这些</h2>
            <ul class="lib-onb-points">
              <li>
                <span class="lib-onb-pic"><Icon name={I.CHECK} size="sm" aria-hidden="true" /></span>
                <span>
                  <b>不改动网盘</b>
                  <span>只读取视频与同目录资料，不移动、不重命名文件。</span>
                </span>
              </li>
              <li>
                <span class="lib-onb-pic"><Icon name={I.LINK} size="sm" aria-hidden="true" /></span>
                <span>
                  <b>来源可调</b>
                  <span>
                    优先读取本地 NFO，再按分类各自的来源顺序匹配。
                    <button
                      type="button"
                      class="lib-onb-link"
                      data-action="onb-sources"
                      onClick={() => openPreferences(['sources'])}
                    >
                      调整来源
                    </button>
                  </span>
                </span>
              </li>
              <li>
                <span class="lib-onb-pic"><Icon name={I.SETTINGS} size="sm" aria-hidden="true" /></span>
                <span>
                  <b>随时可停</b>
                  <span>扫描在后台进行；关闭或清空在 偏好设置 → 影库。</span>
                </span>
              </li>
            </ul>
            <div class="lib-onb-src" data-app-lib-onb-sources="">
              {sourceChains.value.map(chain => (
                <div key={chain.category} class="lib-onb-src-row" data-onb-src-cat={chain.category}>
                  <span class="lib-onb-src-label">{chain.label}</span>
                  <span class="lib-onb-src-chain">
                    {chain.names.length
                      ? chain.names.map((name, index) => (
                          <span key={name} class="inline-flex items-center gap-1">
                            {index > 0 && <span class="lib-onb-src-arrow" aria-hidden="true">→</span>}
                            <b>{name}</b>
                          </span>
                        ))
                      : '未启用来源'}
                  </span>
                </div>
              ))}
            </div>
          </section>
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
                    disabled={scopeInvalid.value}
                    loading={starting.value}
                    onClick={() => void startLibrary()}
                  >
                    开启影库
                  </Button>
                  <span class="lib-onb-hint">
                    开启后先扫描并匹配，可随时暂停。之后可在 偏好设置 → 影库 修改范围、来源或关闭。
                  </span>
                </>
              )}
        </div>
        {!props.preview && startError.value && (
          <p class="text-error mt-3 text-sm" role="alert" data-app-lib-onb-error="">
            {startError.value}
          </p>
        )}
      </div>
    )
  },
})
