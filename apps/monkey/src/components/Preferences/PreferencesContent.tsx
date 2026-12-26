import type { FieldRowSlotProps, SelectOption } from '@115master/ui'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type {
  LibraryPreferenceSection,
  PlayerPreferenceSection,
  PreferenceSection,
  PreferenceSectionRoot,
} from './sections'
import type { BrowsingPreferenceKey } from '@/hooks/useBrowsingPreferences'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import type { IconValue } from '@/icons'
import type { ImageClickZoom } from '@/utils/userSettings'
import { GM_info } from '$'
import { ActionRow, FieldGroup, FieldRow, Input, scrollbar, Select, Switch, vScrollFade } from '@115master/ui'
import { playerCoreMetadata } from 'virtual:player-core-metadata'
import { computed, defineComponent, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import PKG from '@/../package.json'
import tmdbLogo from '@/assets/tmdb.svg?url'
import { ReleaseHistory } from '@/components/Releases/ReleaseHistory'
import { isPreviewVersion } from '@/components/Releases/version'
import { useSponsorDialog } from '@/components/Sponsor'
import ThemeToggle from '@/components/ThemeToggle'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useDebugMode } from '@/hooks/useDebugMode'
import { useDefaultOpenMaster } from '@/hooks/useDefaultOpenMaster'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useSearchPreferences } from '@/hooks/useSearchPreferences'
import { I, Icon } from '@/icons'
import { openExternalLinkInTab } from '@/utils/openExternalLinkInTab'
import { IMAGE_CLICK_ZOOM_VALUES } from '@/utils/userSettings'
import { ABOUT_LINKS, ABOUT_RELEASES, ABOUT_SPONSOR, ABOUT_STABLE_INSTALL } from './aboutLinks'
import AccountPreferences from './AccountPreferences'
import CachePreferences from './CachePreferences'
import GalleryPreferences from './GalleryPreferences'
import LibraryPreferences from './LibraryPreferences'
import MagnetPreferences from './MagnetPreferences'
import { MotionPreferenceSelect } from './MotionPreferenceSelect'
import PlayerPreferences from './PlayerPreferences'
import { PreferenceHelp } from './PreferenceHelp'
import { PreferencesSearchTargetKey } from './searchTarget'
import { LIBRARY_KEY_KEYWORDS, LIBRARY_SOURCE_KEYWORDS, PLAYER_PREFERENCE_SECTIONS, PREFERENCE_SECTIONS } from './sections'
import ShortcutsPreferences from './Shortcuts/ShortcutsPreferences'

const ICONS = {
  account: I.ACCOUNT,
  display: I.THEME_LIGHT,
  search: I.SEARCH,
  shortcuts: I.SHORTCUTS,
  cache: I.CACHE,
  magnet: I.DOWNLOAD,
  player: I.PLAY,
  library: I.MEDIA_LIBRARY,
  releases: I.DOCUMENT,
  about: I.ABOUT,
} satisfies Record<PreferenceSectionRoot, IconValue>

const PLAYER_ICONS = {
  play: I.PLAY,
  controls: I.SETTINGS,
  shortcuts: I.SHORTCUTS,
} satisfies Record<PlayerPreferenceSection, IconValue>

const DESKTOP_MQ = '(min-width: 640px)'
const MOVIE_INFO_HELP = '按文件名匹配影片信息（JavDB、JavBus）'
const ACTRESS_AVATAR_HELP = '按文件夹名显示演员头像'

interface BrowsingToggleRow {
  key: BrowsingPreferenceKey
  id: string
  label: string
  helpTitle: string
  helpText: string
}

const DRIVE_BROWSING_ROWS: readonly BrowsingToggleRow[] = [
  {
    key: 'showDriveActressAvatar',
    id: 'pref-drive-actress-avatar',
    label: '显示演员头像',
    helpTitle: 'Space 列表显示演员头像帮助',
    helpText: ACTRESS_AVATAR_HELP,
  },
]

const OFFICIAL_BROWSING_ROWS: readonly BrowsingToggleRow[] = [
  {
    key: 'showOfficialMoviePreview',
    id: 'pref-official-movie-preview',
    label: '显示影片资料',
    helpTitle: '115 原生列表显示影片资料帮助',
    helpText: MOVIE_INFO_HELP,
  },
  {
    key: 'showOfficialActressAvatar',
    id: 'pref-official-actress-avatar',
    label: '显示演员头像',
    helpTitle: '115 原生列表显示演员头像帮助',
    helpText: ACTRESS_AVATAR_HELP,
  },
]

const DRIVE_LIST_MODE_OPTIONS: readonly SelectOption<DriveListMode>[] = [
  { value: 'pagination', label: '翻页' },
  { value: 'infinite', label: '滚动加载' },
]

const IMAGE_CLICK_ZOOM_OPTIONS = IMAGE_CLICK_ZOOM_VALUES.map(value => ({
  value,
  label: `${value}×`,
}))

function renderToggleRow(row: {
  id: string
  label: string
  helpTitle: string
  helpText: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <FieldRow key={row.id} label={row.label} htmlFor={row.id}>
      {{
        labelAddon: () => <PreferenceHelp title={row.helpTitle} text={row.helpText} />,
        default: ({ id }: FieldRowSlotProps) => (
          <Switch
            id={id}
            size="sm"
            modelValue={row.checked}
            onUpdate:modelValue={row.onChange}
          />
        ),
      }}
    </FieldRow>
  )
}

const PreferencesContent = defineComponent({
  name: 'PreferencesContent',

  directives: { 'scroll-fade': vScrollFade },

  props: {
    section: {
      type: Array as unknown as PropType<PreferenceSection | null>,
      default: null,
    },
  },

  emits: {
    'update:section': (_section: PreferenceSection, _focusKeys?: boolean) => true,
    'openLibraryPage': (_section: LibraryPreferenceSection, _event: MouseEvent) => true,
    'back': () => true,
    'loggedOut': () => true,
  },

  slots: Object as SlotsType<{
    sidebarHeader?: () => VNodeChild
    header?: () => VNodeChild
  }>,

  setup(props, { emit, slots }) {
    const mode = useDriveListMode()
    const browsing = useBrowsingPreferences()
    const headerSearch = inject(PreferencesSearchTargetKey, null)
    const search = useSearchPreferences()
    const debugMode = useDebugMode()
    const defaultOpenMaster = useDefaultOpenMaster()
    const scriptName = GM_info?.script?.name ?? '115Master'
    const scriptVersion = GM_info?.script?.version || PKG.version
    const isPreviewChannel = isPreviewVersion(scriptVersion)
    const openSponsor = useSponsorDialog()
    const isDesktop = ref(
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(DESKTOP_MQ).matches
        : false,
    )
    let mql: MediaQueryList | undefined

    onMounted(() => {
      mql = window.matchMedia(DESKTOP_MQ)
      isDesktop.value = mql.matches
      mql.addEventListener('change', onChange)
    })

    onBeforeUnmount(() => {
      mql?.removeEventListener('change', onChange)
    })

    function onChange(e: MediaQueryListEvent) {
      isDesktop.value = e.matches
    }

    /** 桌面端无选中时回退到第一项,移动端保持 null 表示一级菜单 */
    const display = computed<PreferenceSectionRoot | null>(() => {
      if (props.section)
        return props.section[0] === 'player' && props.section[1] === 'shortcuts' ? 'shortcuts' : props.section[0]
      return isDesktop.value ? PREFERENCE_SECTIONS[0].id : null
    })

    /** 桌面端停用网站二级页接管整个内容区（隐藏默认 header 与关闭按钮） */
    const blockedDesktop = computed(() => isDesktop.value
      && props.section?.[0] === 'magnet'
      && props.section[1] === 'blocked')

    const filter = ref('')
    const sections = computed((): readonly (typeof PREFERENCE_SECTIONS[number] & { focusKeys?: boolean })[] => {
      const query = filter.value.trim().toLowerCase()
      if (!query)
        return PREFERENCE_SECTIONS
      const matches = (keyword: string) => keyword.toLowerCase().includes(query)
      return PREFERENCE_SECTIONS.flatMap((section) => {
        if (section.id === 'library' && LIBRARY_KEY_KEYWORDS.some(matches))
          return [{ ...section, label: '来源密钥', target: ['library', 'sources'] as const, focusKeys: true }]
        if (matches(section.label) || matches(section.id) || section.keywords.some(matches))
          return [section]
        if (section.id === 'library' && LIBRARY_SOURCE_KEYWORDS.some(matches))
          return [{ ...section, target: ['library', 'sources'] as const }]
        return []
      })
    })

    function renderFilter() {
      return (
        <Input
          size="sm"
          type="search"
          aria-label="搜索偏好设置"
          placeholder="搜索偏好设置"
          value={filter.value}
          onInput={event => filter.value = (event.target as HTMLInputElement).value}
        />
      )
    }

    function pick(section: PreferenceSection, focusKeys?: boolean) {
      if (focusKeys)
        emit('update:section', section, true)
      else
        emit('update:section', section)
    }

    function renderBrowsingRows(rows: readonly BrowsingToggleRow[]) {
      return rows.map(row => renderToggleRow({
        ...row,
        checked: browsing[row.key].value,
        onChange: checked => browsing[row.key].value = checked,
      }))
    }

    function renderDesktopNav() {
      return (
        <div class="app-dialog-sider flex min-h-0 w-44 shrink-0 flex-col">
          {slots.sidebarHeader?.()}
          <div class="px-3 pt-2">{renderFilter()}</div>
          <nav
            v-scroll-fade="compact"
            aria-label="偏好设置分类"
            class={[
              ...scrollbar('sm'),
              'flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-y-none px-3 pt-5 pb-4',
            ]}
          >
            {!sections.value.length && <p class="ui-text-muted px-3 py-2 text-sm">没有匹配的设置</p>}
            {sections.value.map(section => (
              <div key={section.id} class="flex flex-col gap-1">
                <button
                  type="button"
                  class={[
                    'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ease-[var(--ui-ease-standard)]',
                    display.value === section.id
                      ? section.id === 'player'
                        ? 'text-base-content hover:bg-base-content/5 font-medium'
                        : 'bg-base-content/10 hover:bg-base-content/15 text-base-content font-medium'
                      : 'ui-text-muted hover:bg-base-content/5 hover:text-base-content',
                  ]}
                  aria-expanded={section.id === 'player' ? display.value === 'player' : undefined}
                  aria-current={display.value === section.id && section.id !== 'player' ? 'page' : undefined}
                  onClick={() => pick(section.desktop ?? section.target, section.focusKeys)}
                >
                  <Icon name={ICONS[section.id]} class="text-base" />
                  <span>{section.label}</span>
                </button>

                {section.id === 'player' && display.value === 'player' && (
                  <div class="ml-5 flex flex-col gap-1 pl-3">
                    {PLAYER_PREFERENCE_SECTIONS.map(child => (
                      <button
                        key={child.id}
                        type="button"
                        class={[
                          'cursor-pointer rounded-lg px-3 py-1.5 text-left text-sm transition-colors ease-[var(--ui-ease-standard)]',
                          props.section?.[0] === 'player' && props.section[1] === child.id
                            ? 'bg-base-content/10 hover:bg-base-content/15 text-base-content font-medium'
                            : 'ui-text-muted hover:bg-base-content/5 hover:text-base-content',
                        ]}
                        aria-current={props.section?.[0] === 'player' && props.section[1] === child.id ? 'page' : undefined}
                        onClick={() => pick(child.target)}
                      >
                        {child.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </nav>
        </div>
      )
    }

    function renderMobileNav() {
      return (
        <nav aria-label="偏好设置分类" class="w-full">
          <div class="mb-3">{renderFilter()}</div>
          <FieldGroup>
            {!sections.value.length && <p class="ui-text-muted px-3 py-2 text-sm">没有匹配的设置</p>}
            {sections.value.map(section => (
              <ActionRow key={section.id} label={section.label} onClick={() => pick(section.target, section.focusKeys)}>
                {{ leading: () => <Icon name={ICONS[section.id]} aria-hidden="true" /> }}
              </ActionRow>
            ))}
          </FieldGroup>
        </nav>
      )
    }

    return () => {
      const showMenu = props.section === null

      return (
        <div class={['relative flex flex-1 flex-col gap-4 sm:min-h-0 sm:flex-row sm:gap-0', display.value === 'shortcuts' && 'min-h-0']}>
          {isDesktop.value ? renderDesktopNav() : showMenu && renderMobileNav()}

          <div
            class={[
              'min-w-0 flex-1 flex-col sm:flex sm:min-h-0',
              showMenu ? 'hidden' : 'flex',
              display.value === 'shortcuts' && 'min-h-0',
            ]}
          >
            {!blockedDesktop.value && slots.header?.()}
            <div
              data-preferences-scroll-pane=""
              v-scroll-fade={isDesktop.value && display.value !== 'player' && display.value !== 'shortcuts' && !blockedDesktop.value}
              class={[
                'flex flex-1 flex-col sm:min-h-0',
                display.value === 'shortcuts' && 'min-h-0',
                blockedDesktop.value
                  ? 'sm:flex sm:overflow-hidden'
                  : display.value === 'player' || display.value === 'shortcuts'
                    ? 'sm:block sm:overflow-hidden'
                    : 'sm:block sm:overflow-y-auto sm:overscroll-y-none sm:p-6',
              ]}
            >
              {display.value === 'display' && (
                <div class="flex flex-col gap-7">
                  <FieldGroup title="启动" label="启动">
                    {renderToggleRow({
                      id: 'pref-default-open-master',
                      label: '打开即进 115Master Space',
                      helpTitle: '打开即进 115Master Space 帮助',
                      helpText: '只在 115 网盘主页生效。侧栏左下角可随时返回官方页面。',
                      checked: defaultOpenMaster.value,
                      onChange: checked => defaultOpenMaster.value = checked,
                    })}
                  </FieldGroup>
                  <FieldGroup title="外观" label="浏览">
                    <FieldRow label="主题">
                      {({ id }: FieldRowSlotProps) => (
                        <span class="w-40 max-w-3/5 shrink-0">
                          <ThemeToggle id={id} />
                        </span>
                      )}
                    </FieldRow>
                    <FieldRow label="动画">
                      {({ id }: FieldRowSlotProps) => (
                        <span class="w-40 max-w-3/5 shrink-0">
                          <MotionPreferenceSelect id={id} />
                        </span>
                      )}
                    </FieldRow>
                  </FieldGroup>
                  <FieldGroup title="Space 列表" label="Space 列表">
                    <FieldRow label="加载方式" htmlFor="drive-list-load-mode">
                      {({ id }: FieldRowSlotProps) => (
                        <Select<DriveListMode>
                          id={id}
                          aria-label="加载方式"
                          size="sm"
                          class="w-40 max-w-3/5 shrink-0"
                          options={DRIVE_LIST_MODE_OPTIONS}
                          modelValue={mode.value}
                          onUpdate:modelValue={value => mode.value = value}
                        />
                      )}
                    </FieldRow>
                    {renderBrowsingRows(DRIVE_BROWSING_ROWS)}
                  </FieldGroup>
                  <FieldGroup title="115 原生列表" label="115 原生列表">
                    {renderBrowsingRows(OFFICIAL_BROWSING_ROWS)}
                  </FieldGroup>
                  <FieldGroup title="图片浏览" label="图片浏览">
                    <FieldRow
                      label="单击放大倍数"
                      htmlFor="image-click-zoom"
                      description="按图片初始大小计算。"
                    >
                      {({ id, describedBy }: FieldRowSlotProps) => (
                        <Select<ImageClickZoom>
                          id={id}
                          aria-describedby={describedBy}
                          size="sm"
                          class="w-40 max-w-3/5 shrink-0"
                          options={IMAGE_CLICK_ZOOM_OPTIONS}
                          modelValue={browsing.imageClickZoom.value}
                          onUpdate:modelValue={value => browsing.imageClickZoom.value = value}
                        />
                      )}
                    </FieldRow>
                  </FieldGroup>
                </div>
              )}

              {display.value === 'search' && (
                <div class="flex flex-col gap-7">
                  <FieldGroup title="搜索历史" label="搜索历史">
                    <FieldRow label="保留条数" htmlFor="search-history-limit">
                      {{
                        labelAddon: () => (
                          <PreferenceHelp
                            title="搜索历史帮助"
                            text="设为 0 不保存；减少条数会删掉较早记录。"
                          />
                        ),
                        default: ({ id }: FieldRowSlotProps) => (
                          <Input
                            id={id}
                            type="number"
                            min="0"
                            max={Number.MAX_SAFE_INTEGER}
                            step="1"
                            size="sm"
                            class="w-24 shrink-0"
                            value={search.limit.value}
                            onChange={(event) => {
                              const input = event.target as HTMLInputElement
                              if (input.value !== '' && input.validity.valid)
                                search.limit.value = input.valueAsNumber
                              input.value = String(search.limit.value)
                            }}
                          />
                        ),
                      }}
                    </FieldRow>
                  </FieldGroup>
                </div>
              )}

              {display.value === 'shortcuts' && (
                <ShortcutsPreferences
                  initialScope={props.section?.[0] === 'shortcuts' ? props.section[1] : 'player'}
                  headerSearchTarget={headerSearch?.value}
                />
              )}

              {display.value === 'cache' && <CachePreferences />}

              {display.value === 'magnet' && (
                <MagnetPreferences section={props.section} onNavigate={pick} />
              )}

              {display.value === 'account' && (
                <AccountPreferences onLoggedOut={() => emit('loggedOut')} />
              )}

              {display.value === 'player' && props.section?.length === 1 && !isDesktop.value && (
                <nav aria-label="播放器偏好分类">
                  <FieldGroup>
                    {PLAYER_PREFERENCE_SECTIONS.map(section => (
                      <ActionRow key={section.id} label={section.label} onClick={() => pick(section.target)}>
                        {{ leading: () => <Icon name={PLAYER_ICONS[section.id]} aria-hidden="true" /> }}
                      </ActionRow>
                    ))}
                  </FieldGroup>
                </nav>
              )}

              {display.value === 'player' && (props.section?.length !== 1 || isDesktop.value) && (
                <PlayerPreferences
                  tab={props.section?.[0] === 'player' ? (props.section[1] ?? 'play') : 'play'}
                />
              )}

              {props.section?.[0] === 'library' && (
                <div key={props.section.join('/')} data-pref-page={props.section.join('/')} tabindex={-1} class="outline-none">
                  {props.section[1] === 'sources'
                    ? <GalleryPreferences section={props.section} onOpenPage={(section, event) => emit('openLibraryPage', section, event)} onBack={() => emit('back')} />
                    : (
                        <LibraryPreferences
                          scope={props.section[1] === 'scope'}
                          onOpenPage={(section, event) => emit('openLibraryPage', section, event)}
                          onBack={() => emit('back')}
                        />
                      )}
                </div>
              )}

              {display.value === 'releases' && <ReleaseHistory />}

              {display.value === 'about' && (
                <div class="flex flex-col gap-7">
                  <FieldGroup title="应用" label="应用">
                    <ActionRow
                      label={scriptName}
                      href={ABOUT_RELEASES.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={ABOUT_RELEASES.title}
                      aria-label={`${scriptName} v${scriptVersion}，${ABOUT_RELEASES.title}`}
                      onClick={event => openExternalLinkInTab(event, ABOUT_RELEASES.href)}
                    >
                      {{
                        trailing: () => <span class="text-xs tabular-nums">{`v${scriptVersion}`}</span>,
                        chevronIcon: () => <Icon name={ABOUT_RELEASES.icon} size="sm" aria-hidden="true" />,
                      }}
                    </ActionRow>
                    {isPreviewChannel && (
                      <FieldRow
                        label="更新通道"
                        htmlFor={false}
                        description="当前处于预览版通道，脚本管理器将自动获取最新预览更新。"
                      >
                        {() => (
                          <span class="badge badge-sm badge-primary badge-soft shrink-0 text-xs text-nowrap">
                            预览版
                          </span>
                        )}
                      </FieldRow>
                    )}
                    {isPreviewChannel && (
                      <ActionRow
                        label={ABOUT_STABLE_INSTALL.title}
                        description="打开正式版安装页覆盖即可退回，配置与数据不会丢失。"
                        href={ABOUT_STABLE_INSTALL.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={ABOUT_STABLE_INSTALL.title}
                        onClick={event => openExternalLinkInTab(event, ABOUT_STABLE_INSTALL.href)}
                      >
                        {{
                          chevronIcon: () => <Icon name={ABOUT_STABLE_INSTALL.icon} size="sm" aria-hidden="true" />,
                        }}
                      </ActionRow>
                    )}
                  </FieldGroup>
                  <FieldGroup title="影片资料" label="影片资料署名">
                    <div class="flex flex-col items-start gap-2 py-3">
                      <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer">
                        <img src={tmdbLogo} width="92" alt="TMDB" />
                      </a>
                      <p class="ui-text-muted text-xs">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
                    </div>
                  </FieldGroup>
                  <FieldGroup title="调试" label="调试">
                    <FieldRow label="调试模式" htmlFor="debug-mode">
                      {{
                        labelAddon: () => (
                          <PreferenceHelp
                            title="调试模式帮助"
                            text="开启后在文件列表显示番号提取结果，并在播放器进度条下方显示预览图采样状态。"
                          />
                        ),
                        default: ({ id }: FieldRowSlotProps) => (
                          <Switch
                            id={id}
                            size="sm"
                            modelValue={debugMode.value}
                            onUpdate:modelValue={value => debugMode.value = value}
                          />
                        ),
                      }}
                    </FieldRow>
                  </FieldGroup>
                  <FieldGroup title="播放引擎" label="播放引擎" as="dl">
                    <FieldRow label="Native" class="flex-wrap">
                      {() => (
                        <span class="ui-text-muted block text-right text-xs">
                          浏览器内置
                        </span>
                      )}
                    </FieldRow>
                    {playerCoreMetadata.map(core => (
                      <FieldRow key={core.name} label={core.name} class="flex-wrap">
                        {() => (
                          <div class="ui-text-muted max-w-full text-right text-xs">
                            <div class="break-all tabular-nums">
                              v
                              {core.version}
                            </div>
                            <div class="mt-1 flex flex-wrap items-baseline justify-end gap-x-1.5 gap-y-1">
                              <span>{core.upstream ? '提交' : 'Commit'}</span>
                              {core.commitUrl
                                ? (
                                    <a
                                      class="link font-mono"
                                      href={core.commitUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={`${core.name} ${core.upstream ? '提交' : 'Commit'} ${core.commit.slice(0, 7)}`}
                                    >
                                      {core.commit.slice(0, 7)}
                                    </a>
                                  )
                                : <code>{core.commit.slice(0, 7)}</code>}
                            </div>
                            {core.patched && <div class="mt-1">含本地补丁</div>}
                          </div>
                        )}
                      </FieldRow>
                    ))}
                  </FieldGroup>
                  <FieldGroup title="相关链接" label="相关链接">
                    {ABOUT_LINKS.map(item => (
                      <ActionRow
                        key={item.title}
                        label={item.title}
                        href={item.href}
                        target="_blank"
                        rel={item.rel}
                        title={item.title}
                        onClick={event => openExternalLinkInTab(event, item.href)}
                      >
                        {{ leading: () => <Icon name={item.icon} aria-hidden="true" /> }}
                      </ActionRow>
                    ))}
                    <ActionRow label={ABOUT_SPONSOR.title} aria-haspopup="dialog" onClick={openSponsor}>
                      {{ leading: () => <Icon name={ABOUT_SPONSOR.icon} aria-hidden="true" /> }}
                    </ActionRow>
                  </FieldGroup>
                </div>
              )}
            </div>
          </div>
        </div>
      )
    }
  },
})

export default PreferencesContent
