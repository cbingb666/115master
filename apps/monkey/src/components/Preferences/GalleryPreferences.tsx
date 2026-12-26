import type { GallerySite, ScrapableMediaCategory } from '@/gallery/preferences'
import {
  DEFAULT_JAV_ORIGINS,
  getMovieSourceMeta,
  MEDIA_CATEGORY_LABELS,
  SCRAPABLE_MEDIA_CATEGORIES,
} from '@115master/movie-source'
import { Button, FieldGroup, Switch } from '@115master/ui'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useListSort } from '@/hooks/useListSort'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import MovieSourcePreferences from './MovieSourcePreferences'
import { PreferenceHelp } from './PreferenceHelp'
import StashDBPreferences from './StashDBPreferences'
import ThePornDBPreferences from './ThePornDBPreferences'
import TmdbPreferences from './TmdbPreferences'

type Name = GallerySite['name']
type KeySourceName = 'TMDB' | 'StashDB' | 'ThePornDB'

const KEY_SOURCES: readonly KeySourceName[] = ['TMDB', 'StashDB', 'ThePornDB']

const MOVIE_INFO_HELP = '优先读同目录的 NFO；没有时按文件名或番号到影片来源查。'

function isJavSource(id: Name): id is 'JavDB' | 'JavBus' {
  return id === 'JavDB' || id === 'JavBus'
}

function keyComponent(name: KeySourceName) {
  if (name === 'TMDB')
    return TmdbPreferences
  if (name === 'StashDB')
    return StashDBPreferences
  return ThePornDBPreferences
}

export default defineComponent({
  name: 'GalleryPreferences',

  setup() {
    if (!getActivePinia()) {
      return () => (
        <div class="flex flex-col gap-7 outline-none" data-preferences-sources="" role="region" aria-label="影片来源" tabindex={-1}>
          <FieldGroup
            title="需要 Key"
            v-slots={{
              default: () => KEY_SOURCES.map((name) => {
                const Component = keyComponent(name)
                return <Component key={name} />
              }),
              footer: () => (
                <p class="ui-text-muted px-1 pt-2 text-xs">填好 Key 就加入对应分类并启用，之后可在「调整」里改顺序或关闭。</p>
              ),
            }}
          />
        </div>
      )
    }

    const settings = useGallerySettings()
    const mediaLibrary = useMediaLibraryStore()
    const browsing = useBrowsingPreferences()
    const loggedIn = computed(() => !!settings.permission.uid)
    const expandedCategory = ref<ScrapableMediaCategory>()
    const expandedKey = ref<KeySourceName>()
    const advancedSource = ref<'JavDB' | 'JavBus'>()
    const orderError = ref('')
    const rootRef = ref<HTMLElement>()

    const availableNames = computed(() => new Set(settings.available.map(site => site.name)))
    const activeSources = computed<Name[]>(() => {
      if (!expandedCategory.value)
        return []
      return settings.categoryEnabled[expandedCategory.value].filter(id => availableNames.value.has(id))
    })
    const activeSourceSet = computed(() => new Set(activeSources.value))
    const categorySources = computed<Name[]>(() => {
      if (!expandedCategory.value)
        return []
      return settings.categoryOrders[expandedCategory.value].filter(id => availableNames.value.has(id))
    })
    const inactiveSources = computed<Name[]>(() => {
      const active = activeSourceSet.value
      return categorySources.value.filter(id => !active.has(id))
    })

    const sort = useListSort({
      ids: () => activeSources.value,
      expanded: computed(() => Boolean(expandedCategory.value && loggedIn.value && activeSources.value.length > 1)),
      move: (source, target) => moveSource(source, target),
    })

    watch(() => settings.permission.uid, () => {
      sort.cancel()
      expandedCategory.value = undefined
      expandedKey.value = undefined
      advancedSource.value = undefined
      orderError.value = ''
    }, { flush: 'sync' })

    watch(activeSources, (ids) => {
      if (advancedSource.value && !ids.includes(advancedSource.value))
        advancedSource.value = undefined
    }, { flush: 'sync' })

    onBeforeUnmount(() => sort.cancel())

    function focusSwitch(category: ScrapableMediaCategory, id: Name) {
      void nextTick(() => {
        rootRef.value?.querySelector<HTMLInputElement>(
          `[data-switch-source="${id}"][data-switch-cat="${category}"]`,
        )?.focus({ preventScroll: true })
      })
    }

    function toggleCategory(category: ScrapableMediaCategory) {
      if (!loggedIn.value)
        return
      sort.cancel()
      advancedSource.value = undefined
      orderError.value = ''
      expandedCategory.value = expandedCategory.value === category ? undefined : category
    }

    function moveSource(source: string, target: string) {
      const category = expandedCategory.value
      if (!category)
        return
      const current = [...activeSources.value]
      const from = current.indexOf(source as Name)
      const to = current.indexOf(target as Name)
      if (from < 0 || to < 0 || from === to)
        return
      current.splice(from, 1)
      current.splice(to, 0, source as Name)
      const result = settings.setCategoryOrder(category, current)
      orderError.value = result.saved ? '' : '排序未保存，请重试'
    }

    function reorder(event: KeyboardEvent, index: number) {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || sort.phase.value)
        return
      const target = index + (event.key === 'ArrowUp' ? -1 : 1)
      if (target < 0 || target >= activeSources.value.length)
        return
      event.preventDefault()
      const source = activeSources.value[index]
      const targetId = activeSources.value[target]
      if (!source || !targetId)
        return
      const handle = event.currentTarget as HTMLButtonElement
      moveSource(source, targetId)
      void nextTick(() => handle.focus())
    }

    function startDrag(index: number, event: PointerEvent) {
      if (activeSources.value.length <= 1)
        return
      let parent = sort.list.value?.parentElement
      while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY))
        parent = parent.parentElement
      sort.viewport.value = parent ?? document.documentElement
      sort.start(index, event)
    }

    function handleToggleNfo(checked: boolean) {
      orderError.value = settings.setNfo(checked).saved ? '' : '保存失败，请重试'
    }

    function handleResetCategory(category: ScrapableMediaCategory) {
      sort.cancel()
      advancedSource.value = undefined
      orderError.value = settings.resetCategoryOrder(category).saved ? '' : '排序未保存，请重试'
    }

    function handleToggleSource(category: ScrapableMediaCategory, id: Name, checked: boolean) {
      const result = settings.toggleCategorySource(category, id, checked)
      orderError.value = result.saved ? '' : '保存失败，请重试'
      if (!checked && advancedSource.value === id)
        advancedSource.value = undefined
      if (result.saved)
        focusSwitch(category, id)
    }

    function handleExpandedKey(name: KeySourceName, expanded: boolean) {
      if (expanded)
        expandedKey.value = name
      else if (expandedKey.value === name)
        expandedKey.value = undefined
    }

    function renderCategories() {
      return SCRAPABLE_MEDIA_CATEGORIES.map((category) => {
        const label = MEDIA_CATEGORY_LABELS[category]
        const expanded = expandedCategory.value === category
        const enabledIds = settings.categoryEnabled[category].filter(id => availableNames.value.has(id))
        const preview = category === expandedCategory.value ? activeSources.value : enabledIds
        const canAdjust = loggedIn.value && !(expanded && preview.length === 0 && categorySources.value.length === 0)

        return (
          <div key={category} data-cat-block={category}>
            <div class="flex min-h-11 items-center gap-2 py-2 sm:gap-3">
              <span class="w-8 shrink-0 text-sm font-medium">{label}</span>
              <div data-cat-chain={category} class="ui-text-muted flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                {preview.length
                  ? preview.map((id, index) => (
                      <span key={id} class="inline-flex items-center gap-1.5">
                        {index > 0 && <span aria-hidden="true" class="ui-text-muted">→</span>}
                        <span class="truncate">{getMovieSourceMeta(id).name}</span>
                      </span>
                    ))
                  : <span class="ui-text-muted text-xs">未启用来源</span>}
              </div>
              <Button
                size="xs"
                type="button"
                variant="ghost"
                color="primary"
                class="shrink-0"
                aria-expanded={expanded}
                disabled={!canAdjust}
                onClick={() => toggleCategory(category)}
              >
                {expanded ? '收起' : '调整'}
              </Button>
            </div>
            {expanded && renderEditPanel(category, label)}
          </div>
        )
      })
    }

    function renderActiveRow(id: Name, index: number, category: ScrapableMediaCategory, categoryLabel: string) {
      const meta = getMovieSourceMeta(id)
      const site = settings.available.find(item => item.name === id)
      const isJav = isJavSource(id)
      const customOrigin = isJav && site && site.origin !== DEFAULT_JAV_ORIGINS[id] ? site.origin : ''
      const needsHttps = Boolean(site) && !supportedSite(site!)
      const preview = sort.row(index)
      const moving = preview?.offset !== undefined
      const canDrag = loggedIn.value && activeSources.value.length > 1
      const advancedOpen = advancedSource.value === id

      return (
        <li
          key={id}
          data-source-id={id}
          data-source-active="true"
          class={['relative rounded-lg', preview?.slot && 'bg-primary/15 ring-primary/50 ring-1 ring-inset']}
        >
          <div
            class={[
              'bg-base-100 relative flex min-h-11 items-center gap-2 rounded-lg py-1.5 pr-2 text-sm',
              moving && preview.source && 'ui-z-raised ring-primary text-primary shadow-md ring-2',
              moving && (!preview.source || sort.phase.value === 'settling') && 'motion-safe:transition-transform',
            ]}
            style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
          >
            <button
              type="button"
              class={[
                'ui-text-muted -mr-1 flex size-9 shrink-0 touch-none items-center justify-center rounded-lg',
                canDrag ? 'hover:bg-base-content/5 cursor-grab active:cursor-grabbing' : 'cursor-not-allowed opacity-35',
              ]}
              disabled={!canDrag}
              aria-label={`${categoryLabel}，${meta.name}，第 ${index + 1} 位，拖动排序`}
              aria-description="拖动调整顺序，按 Esc 取消。也可按 Alt 加上、下方向键调整位置"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              title={canDrag ? '拖动排序，或按 Alt + ↑ / ↓' : '仅启用一项时无需调整顺序'}
              onPointerdown={event => startDrag(index, event)}
              onPointermove={sort.move}
              onPointerup={sort.drop}
              onPointercancel={sort.cancel}
              onLostpointercapture={sort.cancel}
              onKeydown={event => reorder(event, index)}
            >
              <Icon name={I.DRAG_HANDLE} size="sm" aria-hidden="true" />
            </button>
            <span class="ui-text-muted w-5 shrink-0 text-center text-xs tabular-nums">{(preview?.position ?? index) + 1}</span>
            <div class="mr-auto flex min-w-0 flex-col">
              <div class="flex items-center gap-1.5">
                <span class="truncate font-medium">{meta.name}</span>
                {isJav && (
                  <button
                    type="button"
                    class="ui-text-primary shrink-0 cursor-pointer text-xs hover:underline"
                    aria-expanded={advancedOpen}
                    onClick={() => advancedSource.value = advancedOpen ? undefined : id}
                  >
                    高级
                  </button>
                )}
                {id === 'AniList' && (
                  <span class="ui-text-muted shrink-0 text-xs">跳过纯中文</span>
                )}
              </div>
              {customOrigin && (
                <span class="ui-text-muted truncate text-xs" title={customOrigin}>{customOrigin}</span>
              )}
            </div>
            {needsHttps && <span class="ui-text-muted shrink-0 text-xs">需 HTTPS</span>}
            <Switch
              size="sm"
              aria-label={`启用 ${meta.name}`}
              data-switch-source={id}
              data-switch-cat={category}
              disabled={!loggedIn.value || !site || !supportedSite(site)}
              modelValue={true}
              onUpdate:modelValue={checked => handleToggleSource(category, id, checked)}
            />
          </div>
          {advancedOpen && isJav && <MovieSourcePreferences source={id} />}
        </li>
      )
    }

    function renderInactiveRow(id: Name, category: ScrapableMediaCategory) {
      const meta = getMovieSourceMeta(id)
      const site = settings.available.find(item => item.name === id)
      const needsHttps = Boolean(site) && !supportedSite(site!)
      return (
        <li key={id} data-source-id={id} data-source-active="false">
          <div class="bg-base-100 flex min-h-11 items-center gap-2 rounded-lg py-1.5 pr-2 text-sm opacity-80">
            <span class="size-9 shrink-0" aria-hidden="true" />
            <span class="w-5 shrink-0" aria-hidden="true" />
            <div class="mr-auto flex min-w-0 items-center gap-1.5">
              <span class="truncate font-medium">{meta.name}</span>
              {id === 'AniList' && (
                <span class="ui-text-muted shrink-0 text-xs">跳过纯中文</span>
              )}
            </div>
            {needsHttps && <span class="ui-text-muted shrink-0 text-xs">需 HTTPS</span>}
            <Switch
              size="sm"
              aria-label={`启用 ${meta.name}`}
              data-switch-source={id}
              data-switch-cat={category}
              disabled={!loggedIn.value || !site || !supportedSite(site)}
              modelValue={false}
              onUpdate:modelValue={checked => handleToggleSource(category, id, checked)}
            />
          </div>
        </li>
      )
    }

    function renderEditPanel(category: ScrapableMediaCategory, categoryLabel: string) {
      const inactive = inactiveSources.value
      return (
        <div
          role="region"
          aria-label={`${categoryLabel}来源顺序`}
          data-source-panel={category}
          class="border-base-content/10 bg-base-200/40 mb-2 rounded-xl border p-2.5"
        >
          <div class="flex items-start justify-between gap-2 px-1 pb-2">
            <div class="flex flex-col gap-0.5">
              <span class="text-xs font-medium">调整顺序</span>
              <span class="ui-text-muted text-xs">拖动左侧手柄排序。</span>
            </div>
            <Button
              size="xs"
              type="button"
              variant="ghost"
              disabled={!loggedIn.value || settings.isCategoryOrderDefault(category)}
              onClick={() => handleResetCategory(category)}
            >
              恢复默认
            </Button>
          </div>
          {orderError.value && <p role="alert" class="text-error px-1 pb-1 text-xs">{orderError.value}</p>}
          {activeSources.value.length
            ? (
                <ul
                  ref={sort.list}
                  role="list"
                  aria-label="已启用来源"
                  class="isolate flex flex-col gap-0.5 p-0.5"
                >
                  {activeSources.value.map((id, index) => renderActiveRow(id, index, category, categoryLabel))}
                </ul>
              )
            : <p class="ui-text-muted px-1 py-2 text-xs">未启用来源</p>}
          {inactive.length > 0 && (
            <>
              <div class="ui-text-muted px-1 pt-2 pb-1 text-xs">已关闭</div>
              <ul role="list" aria-label="已关闭来源" class="flex flex-col gap-0.5 p-0.5">
                {inactive.map(id => renderInactiveRow(id, category))}
              </ul>
            </>
          )}
        </div>
      )
    }

    return () => (
      <div ref={rootRef} data-preferences-sources="" role="region" aria-label="影片来源" tabindex={-1} class="flex flex-col gap-7 outline-none">
        {mediaLibrary.sourcePolicyHint && (
          <div
            aria-live="polite"
            data-media-library-policy-banner=""
            class="border-primary/20 bg-primary/8 text-base-content flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          >
            <Icon name={mediaLibrary.displayState === 'paused' ? I.PAUSE : I.TOAST_INFO} size="sm" class="text-primary shrink-0" aria-hidden="true" />
            <span>{mediaLibrary.sourcePolicyHint}</span>
          </div>
        )}
        <FieldGroup title="来源顺序">
          {{
            actions: () => <span class="ui-text-muted text-xs">{loggedIn.value ? '影库与播放页共用' : '登录后可调整来源'}</span>,
            default: () => (
              <>
                <div class="flex min-h-12 items-center justify-between gap-3 py-2.5">
                  <div class="flex min-w-0 flex-wrap items-center gap-1">
                    <span class="text-sm font-medium">播放页显示影片信息</span>
                    <PreferenceHelp title="播放页显示影片信息帮助">
                      <p class="ui-text-muted p-3 text-sm whitespace-pre-line sm:max-w-72">{MOVIE_INFO_HELP}</p>
                    </PreferenceHelp>
                  </div>
                  <Switch
                    size="sm"
                    class="shrink-0"
                    aria-label="播放页显示影片信息"
                    modelValue={browsing.showPlayerMovieInfo.value}
                    onUpdate:modelValue={checked => browsing.showPlayerMovieInfo.value = checked}
                  />
                </div>
                <div class="flex min-h-12 items-center justify-between gap-4 py-2.5">
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <span class="text-sm font-medium">优先读取本地 NFO</span>
                    <span class="ui-text-muted text-xs">{settings.permission.preferences.nfo ? '同名资料缺失时再联网' : '直接使用在线来源'}</span>
                  </div>
                  <Switch
                    size="sm"
                    class="shrink-0"
                    aria-label="优先读取本地 NFO"
                    disabled={!loggedIn.value}
                    modelValue={settings.permission.preferences.nfo}
                    onUpdate:modelValue={handleToggleNfo}
                  />
                </div>
                {renderCategories()}
              </>
            ),
          }}
        </FieldGroup>
        <FieldGroup
          title="需要 Key"
          v-slots={{
            default: () => KEY_SOURCES.map((name) => {
              const Component = keyComponent(name)
              return (
                <Component
                  key={name}
                  expanded={expandedKey.value === name}
                  onUpdate:expanded={(value: boolean) => handleExpandedKey(name, value)}
                />
              )
            }),
            footer: () => (
              <p class="ui-text-muted px-1 pt-2 text-xs">填好 Key 就加入对应分类并启用，之后可在「调整」里改顺序或关闭。</p>
            ),
          }}
        />
      </div>
    )
  },
})
