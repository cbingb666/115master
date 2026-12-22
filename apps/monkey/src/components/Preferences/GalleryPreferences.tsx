import type { GallerySite, ScrapableMediaCategory } from '@/gallery/preferences'
import {
  DEFAULT_CATEGORY_PRIMARY_SOURCE,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getMovieSourceMeta,
  MEDIA_CATEGORY_LABELS,
  SCRAPABLE_MEDIA_CATEGORIES,
} from '@115master/movie-source'
import { Button, FieldGroup, SegmentedControl, Switch } from '@115master/ui'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useGalleryMatchingActive } from '@/gallery/matchingState'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { useListSort } from '@/hooks/useListSort'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import MovieSourcePreferences from './MovieSourcePreferences'
import StashDBPreferences from './StashDBPreferences'
import ThePornDBPreferences from './ThePornDBPreferences'
import TmdbPreferences from './TmdbPreferences'

type Name = GallerySite['name']
type ConfigurableName = 'JavDB' | 'JavBus' | 'TMDB' | 'StashDB' | 'ThePornDB'

const CONFIGURABLE_SOURCES: readonly ConfigurableName[] = ['JavDB', 'JavBus', 'TMDB', 'StashDB', 'ThePornDB']
const CONFIGURABLE_SET = new Set<Name>(CONFIGURABLE_SOURCES)

const CATEGORY_OPTIONS = SCRAPABLE_MEDIA_CATEGORIES.map(value => ({
  value,
  label: MEDIA_CATEGORY_LABELS[value],
}))

function isConfigurableSource(name: Name): name is ConfigurableName {
  return CONFIGURABLE_SET.has(name)
}

function renderForm(name: ConfigurableName) {
  if (name === 'TMDB')
    return <TmdbPreferences key={name} data-source-config={name} />
  if (name === 'StashDB')
    return <StashDBPreferences key={name} data-source-config={name} />
  if (name === 'ThePornDB')
    return <ThePornDBPreferences key={name} data-source-config={name} />
  return <MovieSourcePreferences key={name} source={name} data-source-config={name} />
}

export default defineComponent({
  name: 'GalleryPreferences',
  setup() {
    if (!getActivePinia()) {
      const fallbackOrder = DEFAULT_MOVIE_SOURCE_ORDER.filter(isConfigurableSource)
      return () => <div class="flex flex-col gap-7">{fallbackOrder.map(renderForm)}</div>
    }

    const settings = useGallerySettings()
    const mediaLibrary = useMediaLibraryStore()
    const matchingActive = useGalleryMatchingActive()
    const activeGroup = ref<ScrapableMediaCategory>('movie')
    const inactiveExpanded = ref(false)
    const feedback = ref('')
    const failed = ref(false)
    let feedbackTimer: ReturnType<typeof setTimeout> | undefined

    const enabled = computed(() => !!settings.permission.uid)
    const enabledSiteSet = computed(() => new Set(settings.permission.preferences.sites.map(site => site.name)))

    /** 当前分组的启用项（按该分组独立顺位连续编号） */
    const activeSources = computed<Name[]>(() => {
      const full = settings.categoryOrders[activeGroup.value]
      const onSet = enabledSiteSet.value
      return full.filter(id => onSet.has(id))
    })

    /** 当前分组的未启用项（按该分组默认固定次序展示，无编号/手柄/徽章） */
    const inactiveSources = computed<Name[]>(() => {
      const onSet = enabledSiteSet.value
      return DEFAULT_CATEGORY_SOURCE_ORDERS[activeGroup.value].filter(id => !onSet.has(id))
    })

    const sort = useListSort({
      ids: () => activeSources.value,
      expanded: computed(() => enabled.value && activeSources.value.length > 1),
      move: (source, target) => move(
        activeSources.value.findIndex(id => id === source),
        activeSources.value.findIndex(id => id === target),
      ),
    })

    watch(() => settings.permission.uid, () => {
      sort.cancel()
      clearFeedback()
    }, { flush: 'sync' })

    watch(activeGroup, () => {
      sort.cancel()
      inactiveExpanded.value = false
    }, { flush: 'sync' })

    function clearFeedback() {
      if (feedbackTimer !== undefined) {
        clearTimeout(feedbackTimer)
        feedbackTimer = undefined
      }
      feedback.value = ''
      failed.value = false
    }

    function showFeedback(message: string, isError = false) {
      if (feedbackTimer !== undefined)
        clearTimeout(feedbackTimer)
      feedback.value = message
      failed.value = isError
      if (!isError) {
        feedbackTimer = setTimeout(() => {
          feedback.value = ''
          feedbackTimer = undefined
        }, 2000)
      }
    }

    onBeforeUnmount(() => {
      if (feedbackTimer !== undefined)
        clearTimeout(feedbackTimer)
    })

    function formatOrderSuffix(affectedCount: number): string {
      if (!affectedCount)
        return ''
      if (mediaLibrary.sourceOrderToastSuffix)
        return mediaLibrary.sourceOrderToastSuffix
      if (matchingActive.value)
        return '，后续匹配按新顺序进行'
      return ''
    }

    function move(from: number, to: number) {
      const current = [...activeSources.value]
      const id = current[from]
      if (!id || to < 0 || to >= current.length || from === to)
        return
      current.splice(from, 1)
      current.splice(to, 0, id)
      const result = settings.setCategoryOrder(activeGroup.value, current)
      if (!result.saved) {
        showFeedback('排序未保存，请重试', true)
        return
      }
      const groupLabel = MEDIA_CATEGORY_LABELS[activeGroup.value]
      const sourceLabel = getMovieSourceMeta(id).name
      showFeedback(`${groupLabel} · ${sourceLabel} 已移至第 ${to + 1} 位${formatOrderSuffix(result.affectedCategories.length)}`)
    }

    function reorder(event: KeyboardEvent, index: number) {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || sort.phase.value)
        return
      const target = index + (event.key === 'ArrowUp' ? -1 : 1)
      if (target < 0 || target >= activeSources.value.length)
        return
      event.preventDefault()
      const handle = event.currentTarget as HTMLButtonElement
      move(index, target)
      void nextTick(() => handle.focus())
    }

    function start(index: number, event: PointerEvent) {
      if (activeSources.value.length <= 1)
        return
      let parent = sort.list.value?.parentElement
      while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY))
        parent = parent.parentElement
      sort.viewport.value = parent ?? document.documentElement
      sort.start(index, event)
    }

    function handleToggleNfo(checked: boolean) {
      const result = settings.setNfo(checked)
      if (!result.saved) {
        showFeedback('保存失败，请重试', true)
        return
      }
      showFeedback(`优先读取本地 NFO 已${checked ? '开启' : '关闭'}`)
    }

    function handleToggleSource(id: Name, checked: boolean) {
      const result = settings.toggleSource(id, checked)
      if (!result.saved) {
        showFeedback('保存失败，请重试', true)
        return
      }
      if (!checked)
        inactiveExpanded.value = true
      const meta = getMovieSourceMeta(id)
      const sharedAcrossGroups = meta.categories.length > 1
      showFeedback(`${meta.name} 已${checked ? '开启' : '关闭'}${sharedAcrossGroups ? '，各分类已同步' : ''}`)
    }

    function handleResetAllOrders() {
      const result = settings.resetAllOrders()
      if (!result.saved) {
        showFeedback('排序未保存，请重试', true)
        return
      }
      showFeedback(`已恢复全部默认排序${formatOrderSuffix(result.affectedCategories.length)}`)
      void nextTick(() => {
        const activeRadio = document.querySelector<HTMLInputElement>(
          `[data-source-group-tabs] input[type="radio"][value="${activeGroup.value}"]`,
        )
        activeRadio?.focus({ preventScroll: true })
      })
    }

    function focusSourceConfig(name: ConfigurableName) {
      const container = document.querySelector<HTMLElement>(`[data-source-config="${name}"]`)
      if (!container)
        return
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      const input = container.querySelector<HTMLInputElement>('input')
      input?.focus()
    }

    function renderActiveRow(id: Name, index: number) {
      const meta = getMovieSourceMeta(id)
      const groupLabel = MEDIA_CATEGORY_LABELS[activeGroup.value]
      const site = settings.available.find(item => item.name === id)
      const isPrimaryRecommended = index === 0 && id === DEFAULT_CATEGORY_PRIMARY_SOURCE[activeGroup.value]
      const needsHttps = Boolean(site) && !supportedSite(site!)
      const customOrigin = (id === 'JavBus' || id === 'JavDB') && site && site.origin !== DEFAULT_JAV_ORIGINS[id]
        ? site.origin
        : ''
      const preview = sort.row(index)
      const moving = preview?.offset !== undefined
      const canDrag = enabled.value && activeSources.value.length > 1

      return (
        <li
          key={id}
          data-source-id={id}
          data-source-active="true"
          class={['relative rounded-lg', preview?.slot && 'bg-primary/15 ring-primary/50 ring-1 ring-inset']}
        >
          <div
            class={[
              'bg-base-100 relative flex min-h-11.5 items-center gap-2 rounded-lg py-1.5 pr-3 text-sm',
              moving && preview.source && 'ui-z-raised ring-primary text-primary shadow-md ring-2',
              moving && (!preview.source || sort.phase.value === 'settling') && 'motion-safe:transition-transform',
            ]}
            style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
          >
            <button
              type="button"
              class={[
                'ui-text-muted -mr-1 flex size-10 shrink-0 touch-none items-center justify-center rounded-lg',
                canDrag ? 'hover:bg-base-content/5 cursor-grab active:cursor-grabbing' : 'cursor-not-allowed opacity-35',
              ]}
              disabled={!canDrag}
              aria-label={`${groupLabel}，${meta.name}，第 ${index + 1} 位，拖动排序`}
              aria-description="拖动调整顺序，按 Esc 取消。也可按 Alt 加上、下方向键调整位置"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              title={canDrag ? '拖动排序，或按 Alt + ↑ / ↓' : '仅启用一项时无需调整顺序'}
              onPointerdown={event => start(index, event)}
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
                {isPrimaryRecommended && (
                  <span class="badge badge-xs badge-primary badge-soft shrink-0">推荐首选</span>
                )}
              </div>
              {customOrigin && (
                <span class="ui-text-muted truncate text-xs" title={customOrigin}>{customOrigin}</span>
              )}
            </div>
            {id === 'AniList' && (
              <span class="ui-text-muted shrink-0 text-xs">跳过纯中文</span>
            )}
            {needsHttps && <span class="ui-text-muted shrink-0 text-xs">需 HTTPS</span>}
            <Switch
              size="sm"
              aria-label={id === 'TMDB' ? '长廊和播放器使用 TMDB' : `长廊使用 ${meta.name}`}
              disabled={!enabled.value || !site || !supportedSite(site)}
              modelValue={true}
              onUpdate:modelValue={checked => handleToggleSource(id, checked)}
            />
          </div>
        </li>
      )
    }

    function renderInactiveRow(id: Name) {
      const meta = getMovieSourceMeta(id)
      const site = settings.available.find(item => item.name === id)
      const requiresKey = meta.authType !== 'none'
      const needsKeyConfig = requiresKey && !site
      const needsHttps = Boolean(site) && !supportedSite(site!)

      return (
        <div
          key={id}
          data-source-id={id}
          data-source-active="false"
          class="border-base-content/6 flex min-h-11 items-center gap-2 border-t px-3 py-1.5 text-sm"
        >
          <span class="mr-auto truncate font-medium opacity-80">{meta.name}</span>
          {id === 'AniList' && (
            <span class="ui-text-muted shrink-0 text-xs">跳过纯中文</span>
          )}
          {needsHttps && <span class="ui-text-muted shrink-0 text-xs">需 HTTPS</span>}
          {needsKeyConfig && isConfigurableSource(id)
            ? (
                <Button
                  size="xs"
                  type="button"
                  variant="soft"
                  class="shrink-0"
                  onClick={() => focusSourceConfig(id)}
                >
                  配置 API Key
                </Button>
              )
            : (
                <Switch
                  size="sm"
                  aria-label={id === 'TMDB' ? '长廊和播放器使用 TMDB' : `长廊使用 ${meta.name}`}
                  disabled={!enabled.value || !site || !supportedSite(site)}
                  modelValue={false}
                  onUpdate:modelValue={checked => handleToggleSource(id, checked)}
                />
              )}
        </div>
      )
    }

    const inactiveSummary = computed(() => {
      const list = inactiveSources.value
      const names = list.map(id => getMovieSourceMeta(id).name)
      return names.length <= 2
        ? `未启用 · ${list.length}　${names.join('、')}`
        : `未启用 · ${list.length}`
    })

    const policyHint = computed(() => {
      if (!enabled.value)
        return '账号尚未确认，长廊不会查询资料。'
      if (!mediaLibrary.sourcePolicyHint && matchingActive.value)
        return '长廊匹配中。调序后保留已有封面，未匹配和失败项自动重试。'
      return '排序适用于长廊和影库。播放页仅支持部分来源。'
    })

    return () => (
      <div class="flex flex-col gap-7">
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
        <FieldGroup label="优先读取本地 NFO">
          <div class="flex min-h-14 items-center justify-between gap-4 py-2.5">
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="text-sm font-medium">优先读取本地 NFO</span>
              <span class="ui-text-muted text-xs">先读同目录的同名资料，缺失时再联网。</span>
            </div>
            <Switch
              size="sm"
              aria-label="启用本地 NFO"
              disabled={!enabled.value}
              modelValue={settings.permission.preferences.nfo}
              onUpdate:modelValue={handleToggleNfo}
            />
          </div>
        </FieldGroup>

        <FieldGroup
          title="在线来源顺序"
          label="在线来源顺序"
          v-slots={{
            actions: () => (
              <Button
                size="xs"
                type="button"
                variant="ghost"
                color="primary"
                disabled={!enabled.value || settings.isDefaultOrder}
                title="仅恢复四类顺序，保留开关、密钥和主站地址"
                aria-description="仅恢复四类顺序，保留开关、密钥和主站地址"
                onClick={handleResetAllOrders}
              >
                恢复全部默认排序
              </Button>
            ),
            footer: () => (
              <div class="mt-2 px-1">
                <p class="ui-text-muted text-xs">{policyHint.value}</p>
              </div>
            ),
          }}
        >
          <div class="flex flex-col gap-3 py-3">
            <p class="ui-text-muted text-xs">分类独立排序，开关共享。恢复时保留开关和配置。</p>
            <SegmentedControl
              data-source-group-tabs=""
              class="w-full"
              size="sm"
              aria-label="影片类型"
              options={CATEGORY_OPTIONS}
              modelValue={activeGroup.value}
              onUpdate:modelValue={value => activeGroup.value = value}
            />
            <div class="border-base-content/10 overflow-hidden rounded-xl border">
              {activeSources.value.length
                ? (
                    <ul
                      ref={sort.list}
                      role="list"
                      aria-label={`${MEDIA_CATEGORY_LABELS[activeGroup.value]}查询顺序`}
                      class="isolate flex flex-col gap-0.5 p-1"
                    >
                      {activeSources.value.map(renderActiveRow)}
                    </ul>
                  )
                : (
                    <p class="ui-text-muted px-3 py-3 text-sm">未启用在线来源</p>
                  )}
              {inactiveSources.value.length > 0 && (
                <details
                  class="bg-base-200/40 border-base-content/8 border-t"
                  open={inactiveExpanded.value || !activeSources.value.length}
                  onToggle={(event) => {
                    inactiveExpanded.value = (event.currentTarget as HTMLDetailsElement).open
                  }}
                >
                  <summary class="ui-text-muted hover:text-base-content cursor-pointer px-3 py-2 text-xs select-none">
                    {inactiveSummary.value}
                  </summary>
                  <div class="flex flex-col">
                    {inactiveSources.value.map(renderInactiveRow)}
                  </div>
                </details>
              )}
            </div>
          </div>
        </FieldGroup>

        <div
          role="status"
          aria-live="polite"
          data-source-feedback-toast=""
          class={feedback.value
            ? [
                'ui-z-toast pointer-events-none fixed bottom-7 left-1/2 max-w-[90vw] -translate-x-1/2 rounded-full px-4.5 py-2 text-xs font-medium whitespace-nowrap shadow-lg',
                failed.value ? 'bg-error text-error-content' : 'bg-base-content text-base-100',
              ]
            : 'sr-only'}
        >
          {feedback.value}
        </div>

        {CONFIGURABLE_SOURCES.map(renderForm)}
      </div>
    )
  },
})
