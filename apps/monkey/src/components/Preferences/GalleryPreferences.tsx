import type { PropType } from 'vue'
import type { LibraryPreferenceSection } from './sections'
import type { GallerySite, ScrapableMediaCategory } from '@/gallery/preferences'
import { getMovieSourceMeta, MEDIA_CATEGORY_LABELS, SCRAPABLE_MEDIA_CATEGORIES } from '@115master/movie-source'
import { ActionMenu, ActionRow, Button, FieldGroup, FieldRow, Switch } from '@115master/ui'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, ref, shallowRef } from 'vue'
import { KEY_SOURCE_NAMES, supportedSite, useGallerySettings } from '@/gallery/preferences'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useListSort } from '@/hooks/useListSort'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { catalogs, offlineVersions } from '@/offline'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { userSettings } from '@/utils/userSettings'
import MovieSourcePreferences from './MovieSourcePreferences'
import OfflinePreferences from './OfflinePreferences'
import SourceKeyPreferences, { sourceKeyCategories } from './SourceKeyPreferences'

type Name = GallerySite['name']

const CategorySources = defineComponent({
  props: {
    category: { type: String as PropType<ScrapableMediaCategory>, required: true },
  },
  setup({ category }) {
    const settings = useGallerySettings()
    const mediaLibrary = useMediaLibraryStore()
    const libreDmmHealth = computed(() => mediaLibrary.snapshot.activeSources?.find(source => source.id === 'LibreDMM')?.health)
    const enabled = computed(() => settings.categorySources[category].enabled)
    const disabled = computed(() => settings.categorySources[category].available.filter(id => !enabled.value.includes(id)))
    const sortable = computed(() => !!settings.permission.uid && enabled.value.length > 1)
    const error = ref('')
    const root = ref<HTMLElement>()
    const menu = shallowRef<{ source: Name, anchor: HTMLButtonElement }>()
    const sort = useListSort({
      ids: () => enabled.value,
      expanded: sortable,
      move: moveSource,
    })

    function moveSource(source: string, target: string) {
      const order = [...enabled.value]
      const from = order.indexOf(source as Name)
      const to = order.indexOf(target as Name)
      if (from < 0 || to < 0 || from === to)
        return
      order.splice(to, 0, ...order.splice(from, 1))
      error.value = settings.setCategoryOrder(category, order).saved ? '' : '排序未保存，请重试。'
    }

    function reorder(event: KeyboardEvent, index: number) {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || sort.phase.value)
        return
      const target = enabled.value[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (!target)
        return
      event.preventDefault()
      const handle = event.currentTarget as HTMLButtonElement
      moveSource(enabled.value[index], target)
      void nextTick(() => handle.focus({ preventScroll: true }))
    }

    function startDrag(index: number, event: PointerEvent) {
      sort.viewport.value = root.value?.closest<HTMLElement>('[data-preferences-scroll-pane]') ?? undefined
      if (sort.viewport.value && !/auto|scroll/.test(getComputedStyle(sort.viewport.value).overflowY))
        sort.viewport.value = root.value?.closest<HTMLElement>('.ui-navigation-stack__content') ?? undefined
      sort.start(index, event)
    }

    function openMoveMenu(source: Name, event: MouseEvent) {
      menu.value = { source, anchor: event.currentTarget as HTMLButtonElement }
    }

    function finishDrag(source: Name, event: PointerEvent) {
      const tapped = event.pointerType === 'touch' && sort.phase.value === 'pending'
      sort.drop(event)
      if (tapped)
        openMoveMenu(source, event)
    }

    function toggle(id: Name, on: boolean) {
      const result = settings.toggleCategorySource(category, id, on)
      error.value = result.saved ? '' : '保存失败，请重试。'
      if (result.saved) {
        void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-switch-source="${id}"]`)?.focus())
      }
    }

    function row(id: Name, index?: number) {
      const { name } = getMovieSourceMeta(id)
      const site = settings.available.find(site => site.name === id)
      const on = index !== undefined
      const preview = on ? sort.row(index) : undefined
      const moving = preview?.offset !== undefined
      const position = preview?.position ?? index
      return (
        <li
          key={id}
          data-source-id={id}
          data-source-active={String(on)}
          class={['relative', preview?.slot && 'bg-primary/15']}
        >
          <div
            class={[
              'app-library-source-row flex min-h-12 items-center gap-2 py-1.5 text-sm',
              moving && preview.source && 'ui-z-raised ring-primary bg-base-200 shadow-md ring-2',
              moving && (!preview.source || sort.phase.value === 'settling') && 'motion-safe:transition-transform',
            ]}
            style={moving ? { transform: `translateY(${preview.offset}px)` } : undefined}
          >
            {on && (
              <>
                <button
                  type="button"
                  disabled={!sortable.value}
                  class="ui-text-muted hover:bg-base-content/5 focus-visible:outline-primary flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg focus-visible:outline-2 disabled:opacity-35"
                  aria-label={`移动 ${name}，第 ${index + 1} 位`}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  aria-haspopup="menu"
                  aria-expanded={menu.value?.source === id}
                  onClick={(event) => {
                    if (!sort.phase.value)
                      openMoveMenu(id, event)
                  }}
                  onPointerdown={event => startDrag(index, event)}
                  onPointermove={sort.move}
                  onPointerup={event => finishDrag(id, event)}
                  onPointercancel={sort.cancel}
                  onLostpointercapture={sort.cancel}
                  onKeydown={event => reorder(event, index)}
                >
                  <Icon name={I.DRAG_HANDLE} size="sm" aria-hidden="true" />
                </button>
                <span class="ui-text-muted w-4 shrink-0 text-center text-xs tabular-nums" aria-hidden="true">{(position ?? index) + 1}</span>
              </>
            )}
            <div class="mr-auto min-w-0">
              <div class="break-words">{name}</div>
              {id === 'AniList' && <div class="ui-text-muted text-xs">跳过纯中文片名</div>}
              {id === 'LibreDMM' && (
                <div class="ui-text-muted text-xs">
                  {on && libreDmmHealth.value === 'cooldown' ? '暂时暂停请求，稍后恢复' : '按需读取 FANZA 数字版资料'}
                </div>
              )}
            </div>
            {site && !supportedSite(site) && <span class="ui-text-muted text-xs">需 HTTPS</span>}
            <Switch
              size="sm"
              aria-label={`启用 ${name}`}
              modelValue={on}
              data-switch-source={id}
              data-switch-cat={category}
              disabled={!settings.permission.uid || !site || !supportedSite(site)}
              onUpdate:modelValue={checked => toggle(id, checked)}
            />
          </div>
        </li>
      )
    }

    function renderMoveMenu() {
      const active = menu.value
      if (!active)
        return null
      const order = enabled.value
      const index = order.indexOf(active.source)
      return (
        <ActionMenu
          open={index >= 0}
          aria-label={`移动 ${getMovieSourceMeta(active.source).name}`}
          anchor={active.anchor}
          groups={[[
            { label: '移到首位', target: order[0] },
            { label: '上移一位', target: order[index - 1] },
            { label: '下移一位', target: order[index + 1] },
            { label: '移到末位', target: order[order.length - 1] },
          ].map(({ label, target }) => ({
            id: label,
            label,
            disabled: !target || target === active.source,
            onSelect: () => {
              if (target)
                moveSource(active.source, target)
              void nextTick(() => active.anchor.focus({ preventScroll: true }))
            },
          }))]}
          onUpdate:open={(open: boolean) => {
            if (!open)
              menu.value = undefined
          }}
        />
      )
    }

    const reset = () => (
      <Button
        size="xs"
        variant="ghost"
        color="primary"
        disabled={!settings.permission.uid || settings.isCategoryOrderDefault(category)}
        onClick={() => {
          sort.cancel()
          error.value = settings.resetCategoryOrder(category).saved ? '' : '排序未保存，请重试。'
        }}
      >
        恢复默认顺序
      </Button>
    )

    return () => (
      <div
        ref={root}
        data-source-panel={category}
        role="region"
        aria-label={`${MEDIA_CATEGORY_LABELS[category]}来源顺序`}
        class="flex flex-col gap-5"
      >
        {renderMoveMenu()}
        {error.value && <p role="alert" class="text-error text-xs">{error.value}</p>}
        {enabled.value.length > 0 && (
          <FieldGroup title="查找顺序">
            {{
              actions: reset,
              default: () => (
                <ul ref={sort.list} role="list" aria-label="已启用来源" class="isolate">
                  {enabled.value.map((id, index) => row(id, index))}
                </ul>
              ),
              footer: () => sortable.value && <p class="ui-text-muted px-2 pt-2 text-xs">拖动手柄排序。点按手柄或按 Enter 可打开调序菜单。</p>,
            }}
          </FieldGroup>
        )}
        {disabled.value.length > 0 && (
          <FieldGroup title={enabled.value.length ? '已关闭' : '已全部关闭'}>
            {{
              actions: enabled.value.length ? undefined : reset,
              default: () => (
                <ul role="list" aria-label="已关闭来源">
                  {disabled.value.map(id => row(id))}
                </ul>
              ),
            }}
          </FieldGroup>
        )}
      </div>
    )
  },
})

export default defineComponent({
  name: 'GalleryPreferences',
  props: {
    section: { type: Array as unknown as PropType<Extract<LibraryPreferenceSection, readonly ['library', 'sources', ...unknown[]]>>, required: true },
  },
  emits: {
    openPage: (_section: LibraryPreferenceSection, _event: MouseEvent) => true,
    back: () => true,
  },
  setup(props, { emit }) {
    if (!getActivePinia())
      return () => null

    const settings = useGallerySettings()
    const mediaLibrary = useMediaLibraryStore()
    const browsing = useBrowsingPreferences()
    const enabled = computed(() => settings.categorySources)
    const configuredKeys = computed(() => KEY_SOURCE_NAMES.filter(id => settings.available.some(site => site.name === id)))
    const movieHelper = computed(() => Boolean(enabled.value.movie.enabled.length || enabled.value.tv_episode.enabled.length))
    const animeHelper = computed(() => enabled.value.anime.enabled.some(id => id === 'Bangumi' || id === 'AniList'))
    const siteOrigins = ['JavDB', 'JavBus'] as const
    const customSites = computed(() => siteOrigins.some(id => userSettings.value.javOrigins[id] !== DEFAULT_JAV_ORIGINS[id]))
    const offlineStatus = computed(() => offlineVersions.value.some(Boolean)
      ? '已启用'
      : catalogs.some(catalog => catalog.current.value) ? '已关闭' : '未安装')
    const nfoError = ref('')

    function link(target: LibraryPreferenceSection, label: string, summary: string, description?: string) {
      return (
        <ActionRow
          key={target.join('/')}
          label={label}
          description={description}
          data-pref-link={target.join('/')}
          onClick={event => emit('openPage', target, event)}
        >
          {{ trailing: () => <span class="ui-text-muted text-right text-xs">{summary}</span> }}
        </ActionRow>
      )
    }

    function overview() {
      const nfo = settings.permission.preferences.nfo
      const online = settings.onlineSourceCount > 0
      const offline = offlineVersions.value.some(Boolean)
      return (
        <>
          <FieldGroup title="本地资料">
            <FieldRow
              label="优先读取本地 NFO"
              htmlFor="pref-source-nfo"
              description={nfo
                ? '优先使用与视频同名的 NFO 文件。'
                : (online || offline ? '使用已启用的离线或在线来源。' : '当前没有可用的影片来源。')}
            >
              {() => (
                <Switch
                  id="pref-source-nfo"
                  size="sm"
                  disabled={!settings.permission.uid}
                  modelValue={nfo}
                  onUpdate:modelValue={value => nfoError.value = settings.setNfo(value).saved ? '' : '保存失败，请重试。'}
                />
              )}
            </FieldRow>
            {nfoError.value && <p role="alert" class="text-error text-xs">{nfoError.value}</p>}
            {link(['library', 'sources', 'offline'], '离线资料库', offlineStatus.value, '按番号查找影片。')}
          </FieldGroup>
          <FieldGroup title="高级设置">
            <FieldRow label="查询超时" htmlFor="pref-match-timeout">
              {() => (
                <select id="pref-match-timeout" value={browsing.matchTimeoutSeconds.value} onChange={event => browsing.matchTimeoutSeconds.value = Number((event.target as HTMLSelectElement).value)}>
                  {[5, 10, 15].map(seconds => (
                    <option key={seconds} value={seconds}>
                      {seconds}
                      {' '}
                      秒
                    </option>
                  ))}
                </select>
              )}
            </FieldRow>
            <FieldRow label="重试次数" htmlFor="pref-match-retries">
              {() => (
                <select id="pref-match-retries" value={browsing.matchRetryLimit.value} onChange={event => browsing.matchRetryLimit.value = Number((event.target as HTMLSelectElement).value)}>
                  {[0, 1, 3, 5].map(count => (
                    <option key={count} value={count}>
                      {count}
                      {' '}
                      次
                    </option>
                  ))}
                </select>
              )}
            </FieldRow>
          </FieldGroup>
          <FieldGroup title="在线来源">
            {{
              default: () => SCRAPABLE_MEDIA_CATEGORIES.map((category) => {
                const activeSources = enabled.value[category].enabled
                const first = activeSources[0]
                return link(
                  ['library', 'sources', category],
                  MEDIA_CATEGORY_LABELS[category],
                  first ? `已启用 ${activeSources.length} 个` : '已关闭',
                  first ? `首选 ${getMovieSourceMeta(first).name}` : undefined,
                )
              }),
              footer: () => <p class="ui-text-muted px-2 pt-2 text-xs">影库、长廊和播放页共用来源设置，各分类独立排序。</p>,
            }}
          </FieldGroup>
          <FieldGroup title="来源管理">
            {link(['library', 'sources', 'keys'], '来源密钥', configuredKeys.value.length ? `已配置 ${configuredKeys.value.length} 个` : '未设置')}
            {link(['library', 'sources', 'helpers'], '辅助识别', movieHelper.value || animeHelper.value ? '自动' : '已暂停')}
            {link(['library', 'sources', 'sites'], '站点地址', customSites.value ? '已自定义' : '默认')}
          </FieldGroup>
          <FieldGroup title="播放页显示">
            <FieldRow label="在播放页显示影片信息" htmlFor="pref-player-movie-info">
              {() => (
                <Switch
                  id="pref-player-movie-info"
                  size="sm"
                  modelValue={browsing.showPlayerMovieInfo.value}
                  onUpdate:modelValue={value => browsing.showPlayerMovieInfo.value = value}
                />
              )}
            </FieldRow>
          </FieldGroup>
        </>
      )
    }

    function helpers() {
      return (
        <>
          <FieldGroup title="电影与剧集">
            <FieldRow label="Wikidata" htmlFor={false} description="片名匹配失败时，用片名和年份查找作品编号。">
              {() => <span class="ui-text-muted text-xs">{movieHelper.value ? '按需联网' : '已暂停'}</span>}
            </FieldRow>
          </FieldGroup>
          <FieldGroup title="动画">
            {{
              default: () => (
                <>
                  <FieldRow label="Bangumi Data" htmlFor={false} description="根据原名、译名和年份查找作品编号。">
                    {() => <span class="ui-text-muted text-xs">{animeHelper.value ? '本地匹配' : '已暂停'}</span>}
                  </FieldRow>
                  <FieldRow label="Anime Offline Database" htmlFor={false} description="根据别名、年份和类型查找 AniList 编号。">
                    {() => <span class="ui-text-muted text-xs">{animeHelper.value ? '本地匹配' : '已暂停'}</span>}
                  </FieldRow>
                </>
              ),
              footer: () => <p class="ui-text-muted px-2 pt-2 text-xs">首次使用时下载索引，之后在本地匹配。</p>,
            }}
          </FieldGroup>
        </>
      )
    }

    function renderPage() {
      const [, , page, source] = props.section
      if (source)
        return <SourceKeyPreferences key={source} source={source} onBack={() => emit('back')} />
      if (page === 'keys') {
        return (
          <div class="flex flex-col gap-3">
            <p class="ui-text-muted px-2 text-xs">每个来源只需配置一次，所有适用分类共用。</p>
            <FieldGroup>
              {{
                default: () => KEY_SOURCE_NAMES.map(id => link(['library', 'sources', 'keys', id], id, configuredKeys.value.includes(id) ? '✓ 已配置' : '未设置', sourceKeyCategories(id))),
                footer: () => <p class="ui-text-muted px-2 pt-2 text-xs">可在各分类中单独开关来源、调整顺序。</p>,
              }}
            </FieldGroup>
          </div>
        )
      }
      if (page === 'offline')
        return <OfflinePreferences />
      if (page === 'helpers')
        return helpers()
      if (page === 'sites') {
        return (
          <FieldGroup title="主站地址">
            {{
              default: () => siteOrigins.map(id => <MovieSourcePreferences key={id} source={id} />),
              footer: () => <p class="ui-text-muted px-2 pt-2 text-xs">更改站点后，需在番号来源中重新启用。</p>,
            }}
          </FieldGroup>
        )
      }
      return (
        <>
          {mediaLibrary.sourcePolicyHint && (
            <p role="status" data-media-library-policy-banner="" class="bg-primary/8 rounded-xl px-3 py-2 text-xs">
              {mediaLibrary.sourcePolicyHint}
            </p>
          )}
          {page ? <CategorySources key={page} category={page} /> : overview()}
        </>
      )
    }

    return () => (
      <div data-preferences-sources="" class="app-library-preferences flex flex-col gap-5 outline-none">
        {renderPage()}
      </div>
    )
  },
})
