import type { GallerySite, SourceListId } from '@/gallery/preferences'
import { DEFAULT_MOVIE_SOURCE_ORDER, getMovieSourceMeta } from '@115master/movie-source'
import { Button, FieldGroup, Switch } from '@115master/ui'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { useListSort } from '@/hooks/useListSort'
import { I, Icon } from '@/icons'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import MovieSourcePreferences from './MovieSourcePreferences'
import StashDBPreferences from './StashDBPreferences'
import ThePornDBPreferences from './ThePornDBPreferences'
import TmdbPreferences from './TmdbPreferences'

type Name = GallerySite['name']
type ConfigurableName = 'JavDB' | 'JavBus' | 'TMDB' | 'StashDB' | 'ThePornDB'

const CONFIGURABLE_SOURCES = new Set<Name>(['JavDB', 'JavBus', 'TMDB', 'StashDB', 'ThePornDB'])

function isConfigurableSource(name: Name): name is ConfigurableName {
  return CONFIGURABLE_SOURCES.has(name)
}

function getSourceDisplayMeta(id: SourceListId): {
  label: string
  description: string
  recommended: boolean
  requiresKey: boolean
} {
  if (id === 'NFO') {
    return {
      label: '本地 NFO',
      description: '同目录同名资料，无需联网',
      recommended: true,
      requiresKey: false,
    }
  }
  const meta = getMovieSourceMeta(id)
  return {
    label: meta.name,
    description: meta.description,
    recommended: meta.recommended,
    requiresKey: meta.authType !== 'none',
  }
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
    const feedback = ref('')
    const failed = ref(false)
    const enabled = computed(() => !!settings.permission.uid)
    const sort = useListSort({
      ids: () => settings.displayOrder,
      expanded: enabled,
      move: (source, target) => move(
        settings.displayOrder.findIndex(id => id === source),
        settings.displayOrder.findIndex(id => id === target),
      ),
    })
    watch(() => settings.permission, () => {
      sort.cancel()
      feedback.value = ''
      failed.value = false
    }, { flush: 'sync' })

    function save(
      sites: GallerySite[],
      displayOrder: SourceListId[],
      message: string,
      nfo = settings.permission.preferences.nfo,
    ) {
      failed.value = !settings.apply(sites, settings.permission.revision, settings.order, {
        nfo,
        displayOrder,
      })
      feedback.value = failed.value ? '保存失败，请重试' : message
    }

    function move(from: number, to: number) {
      const nextDisplayOrder = [...settings.displayOrder]
      const id = nextDisplayOrder[from]
      if (!id || !nextDisplayOrder[to] || from === to)
        return
      nextDisplayOrder.splice(from, 1)
      nextDisplayOrder.splice(to, 0, id)
      const label = getSourceDisplayMeta(id).label
      save(settings.permission.preferences.sites, nextDisplayOrder, `${label} 已移至第 ${to + 1} 位`)
    }

    function reorder(event: KeyboardEvent, index: number) {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || sort.phase.value)
        return
      event.preventDefault()
      const handle = event.currentTarget as HTMLButtonElement
      move(index, index + (event.key === 'ArrowUp' ? -1 : 1))
      void nextTick(() => handle.focus())
    }

    function start(index: number, event: PointerEvent) {
      let parent = sort.list.value?.parentElement
      while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY))
        parent = parent.parentElement
      sort.viewport.value = parent ?? document.documentElement
      sort.start(index, event)
    }

    function focusSourceConfig(name: ConfigurableName) {
      const container = document.querySelector<HTMLElement>(`[data-source-config="${name}"]`)
      if (!container)
        return
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      const input = container.querySelector<HTMLInputElement>('input')
      input?.focus()
    }

    function renderSourceRow(id: SourceListId, index: number) {
      const meta = getSourceDisplayMeta(id)
      const isNfo = id === 'NFO'
      const site = isNfo ? undefined : settings.available.find(item => item.name === id)
      const selected = settings.permission.preferences.sites
      const active = isNfo
        ? settings.permission.preferences.nfo
        : selected.some(item => item.name === id)
      const needsKeyConfig = !isNfo && meta.requiresKey && !site
      const needsHttps = !isNfo && Boolean(site) && !supportedSite(site!)
      const customOrigin = !isNfo && (id === 'JavBus' || id === 'JavDB') && site && site.origin !== DEFAULT_JAV_ORIGINS[id]
        ? site.origin
        : ''
      const preview = sort.row(index)
      const moving = preview?.offset !== undefined

      return (
        <li key={id} data-source-id={id} class={['relative rounded-lg', preview?.slot && 'bg-primary/15 ring-primary/50 ring-1 ring-inset']}>
          <div
            class={[
              'bg-base-100 relative flex min-h-13 items-center gap-2 rounded-lg py-2 pr-4 text-sm',
              moving && preview.source && 'ui-z-raised ring-primary text-primary shadow-md ring-2',
              moving && (!preview.source || sort.phase.value === 'settling') && 'motion-safe:transition-transform',
            ]}
            style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
          >
            <button
              type="button"
              class="ui-text-muted hover:bg-base-content/5 -mr-1 flex size-10 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg active:cursor-grabbing"
              disabled={!enabled.value}
              aria-label={`拖动排序：${meta.label}`}
              aria-description="拖动调整顺序，按 Esc 取消。也可按 Alt 加上、下方向键调整位置"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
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
            <div class="mr-auto flex min-w-0 flex-col gap-0.5">
              <div class="flex items-center gap-1.5">
                <span class="truncate font-medium">{meta.label}</span>
                {meta.recommended && (
                  <span class="badge badge-xs badge-primary badge-soft shrink-0">推荐</span>
                )}
              </div>
              <span class="ui-text-muted truncate text-xs" title={customOrigin || meta.description}>
                {customOrigin || meta.description}
              </span>
            </div>
            {needsKeyConfig && isConfigurableSource(id) && (
              <Button
                size="xs"
                type="button"
                variant="soft"
                class="shrink-0"
                onClick={() => focusSourceConfig(id)}
              >
                配置 API Key
              </Button>
            )}
            {needsHttps && <span class="ui-text-muted shrink-0 text-xs">需 HTTPS</span>}
            <Switch
              size="sm"
              aria-label={id === 'TMDB' ? '长廊和播放器使用 TMDB' : isNfo ? '启用本地 NFO' : `长廊使用 ${meta.label}`}
              disabled={!enabled.value || (!isNfo && (!site || !supportedSite(site)))}
              modelValue={active}
              onUpdate:modelValue={(checked) => {
                if (isNfo) {
                  save(selected, settings.displayOrder, `${meta.label} 已${checked ? '启用' : '停用'}`, checked)
                }
                else if (site) {
                  save(
                    checked ? [...selected, site] : selected.filter(item => item.name !== id),
                    settings.displayOrder,
                    `${meta.label} 已${checked ? '启用' : '停用'}`,
                  )
                }
              }}
            />
          </div>
        </li>
      )
    }

    const configurableForms = computed(() => settings.order.filter(isConfigurableSource))

    return () => (
      <div class="flex flex-col gap-7">
        <FieldGroup title="搜刮顺序" label="搜刮顺序">
          <div class="py-3">
            <ul ref={sort.list} class="isolate flex flex-col gap-1">
              {settings.displayOrder.map(renderSourceRow)}
            </ul>
            <p role="status" class={!enabled.value || failed.value ? ['mt-2 text-xs', failed.value ? 'text-error' : 'ui-text-muted'] : 'sr-only'}>
              {enabled.value ? feedback.value : '账号尚未确认，长廊不会查询资料。'}
            </p>
          </div>
        </FieldGroup>
        {configurableForms.value.map(renderForm)}
      </div>
    )
  },
})
