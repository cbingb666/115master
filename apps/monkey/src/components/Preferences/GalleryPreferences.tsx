import type { GallerySite } from '@/gallery/preferences'
import { FieldGroup, Switch } from '@115master/ui'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { useListSort } from '@/hooks/useListSort'
import { I, Icon } from '@/icons'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import MovieSourcePreferences from './MovieSourcePreferences'
import StashDBPreferences from './StashDBPreferences'
import ThePornDBPreferences from './ThePornDBPreferences'

type Name = GallerySite['name']

function renderForm(name: Name) {
  if (name === 'StashDB')
    return <StashDBPreferences key={name} />
  if (name === 'ThePornDB')
    return <ThePornDBPreferences key={name} />
  return <MovieSourcePreferences key={name} source={name} />
}

export default defineComponent({
  name: 'GalleryPreferences',
  setup() {
    if (!getActivePinia())
      return () => <div class="flex flex-col gap-7">{(['JavDB', 'JavBus', 'StashDB', 'ThePornDB'] as const).map(renderForm)}</div>

    const settings = useGallerySettings()
    const feedback = ref('')
    const failed = ref(false)
    const enabled = computed(() => !!settings.permission.uid)
    const sort = useListSort({
      ids: () => settings.order,
      expanded: enabled,
      move: (source, target) => move(settings.order.findIndex(name => name === source), settings.order.findIndex(name => name === target)),
    })
    watch(() => settings.permission, () => {
      sort.cancel()
      feedback.value = ''
      failed.value = false
    }, { flush: 'sync' })

    function save(sites: GallerySite[], order: Name[], message: string) {
      failed.value = !settings.apply(sites, settings.permission.revision, order)
      feedback.value = failed.value ? '保存失败，请重试' : message
    }

    function move(from: number, to: number) {
      const order = [...settings.order]
      const name = order[from]
      if (!name || !order[to] || from === to)
        return
      order.splice(from, 1)
      order.splice(to, 0, name)
      save(settings.permission.preferences.sites, order, `${name} 已移至第 ${to + 1} 位`)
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

    function renderSite(name: Name, index: number) {
      const site = settings.available.find(item => item.name === name)
      const selected = settings.permission.preferences.sites
      const active = selected.some(item => item.name === name)
      const hint = !site
        ? '未配置'
        : !supportedSite(site)
            ? '需 HTTPS'
            : (name === 'JavBus' || name === 'JavDB') && site.origin !== DEFAULT_JAV_ORIGINS[name] ? site.origin : ''
      const preview = sort.row(index)
      const moving = preview?.offset !== undefined
      return (
        <li key={name} class={['relative rounded-lg', preview?.slot && 'bg-primary/15 ring-primary/50 ring-1 ring-inset']}>
          <div
            class={[
              'bg-base-100 relative flex h-12 items-center gap-2 rounded-lg pr-1 text-sm',
              moving && preview.source && 'ui-z-raised ring-primary text-primary shadow-md ring-2',
              moving && (!preview.source || sort.phase.value === 'settling') && 'motion-safe:transition-transform',
            ]}
            style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
          >
            <button
              type="button"
              class="ui-text-muted hover:bg-base-content/5 flex size-10 cursor-grab touch-none items-center justify-center rounded-lg active:cursor-grabbing"
              disabled={!enabled.value}
              aria-label={`拖动排序：${name}`}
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
            <span class="ui-text-muted tabular-nums">{(preview?.position ?? index) + 1}</span>
            <span class="mr-auto font-medium">{name}</span>
            {hint && <span class="ui-text-muted truncate text-xs" title={hint}>{hint}</span>}
            <Switch
              size="sm"
              aria-label={`长廊使用 ${name}`}
              disabled={!enabled.value || !site || !supportedSite(site)}
              modelValue={active}
              onUpdate:modelValue={(checked) => {
                if (site)
                  save(checked ? [...selected, site] : selected.filter(item => item.name !== name), settings.order, `${name} 已${checked ? '启用' : '停用'}`)
              }}
            />
          </div>
        </li>
      )
    }

    return () => (
      <div class="flex flex-col gap-7">
        <FieldGroup title="长廊搜刮顺序" label="长廊搜刮顺序">
          <p class="ui-text-muted py-2 text-sm">长廊先读取同目录 NFO，缺少剧照时按顺序向已启用的站点发送影片编号。站点和图床可见 IP，不发送文件名、路径或视频指纹。密钥只发给对应接口。</p>
          <ul ref={sort.list} class="isolate flex flex-col gap-1">{settings.order.map(renderSite)}</ul>
          <p class={['py-2 text-xs', failed.value ? 'text-error' : 'ui-text-muted']} role="status">
            {!enabled.value ? '账号尚未确认，长廊不会查询资料。' : failed.value ? feedback.value : '拖动手柄或按 Alt + ↑ / ↓ 排序。自动保存到当前账号，改址或换密钥后需重新启用。'}
            {!failed.value && <span class="sr-only">{feedback.value}</span>}
          </p>
        </FieldGroup>
        {settings.order.map(renderForm)}
      </div>
    )
  },
})
