import type { ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import type {
  PlayerPreferenceSection,
  PreferenceSection,
  PreferenceSectionRoot,
} from './sections'
import type { BrowsingPreferenceKey } from '@/hooks/useBrowsingPreferences'
import type { IconValue } from '@/icons'
import { GM_info } from '$'
import { Button, Input, ResponsivePanel } from '@115master/ui'
import { playerCoreMetadata } from 'virtual:player-core-metadata'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import PKG from '@/../package.json'
import ThemeToggle from '@/components/ThemeToggle'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useDebugMode } from '@/hooks/useDebugMode'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useSearchPreferences } from '@/hooks/useSearchPreferences'
import { I, Icon } from '@/icons'
import AccountPreferences from './AccountPreferences'
import CachePreferences from './CachePreferences'
import { MotionPreferenceSelect } from './MotionPreferenceSelect'
import PlayerPreferences from './PlayerPreferences'
import { PLAYER_PREFERENCE_SECTIONS, PREFERENCE_SECTIONS } from './sections'

const ICONS = {
  account: I.ACCOUNT,
  display: I.THEME_LIGHT,
  search: I.SEARCH,
  cache: I.CACHE,
  player: I.PLAY,
  about: I.ABOUT,
} satisfies Record<PreferenceSectionRoot, IconValue>

const PLAYER_ICONS = {
  play: I.PLAY,
  controls: I.SETTINGS,
  shortcuts: I.SHORTCUTS,
} satisfies Record<PlayerPreferenceSection, IconValue>

const DESKTOP_MQ = '(min-width: 640px)'
const MOVIE_INFO_HELP = '根据文件命名匹配影片信息\n支持：JavDB、JavBus'
const ACTRESS_AVATAR_HELP = '根据文件夹名称预览演员头像'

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
    label: '预览演员头像',
    helpTitle: '文件浏览预览演员头像帮助',
    helpText: ACTRESS_AVATAR_HELP,
  },
]

const OFFICIAL_BROWSING_ROWS: readonly BrowsingToggleRow[] = [
  {
    key: 'showOfficialMoviePreview',
    id: 'pref-official-movie-preview',
    label: '预览影片资料',
    helpTitle: '官方文件浏览预览影片资料帮助',
    helpText: MOVIE_INFO_HELP,
  },
  {
    key: 'showOfficialActressAvatar',
    id: 'pref-official-actress-avatar',
    label: '预览演员头像',
    helpTitle: '官方文件浏览预览演员头像帮助',
    helpText: ACTRESS_AVATAR_HELP,
  },
]

const PLAYER_BROWSING_ROWS: readonly BrowsingToggleRow[] = [
  {
    key: 'showPlayerMovieInfo',
    id: 'pref-player-movie-info',
    label: '展示影片信息',
    helpTitle: '播放页展示影片信息帮助',
    helpText: MOVIE_INFO_HELP,
  },
]

function renderHelpButton(title: string, text: string) {
  return (
    <ResponsivePanel title={title} placement="bottom-start">
      {{
        target: (trigger: ResponsivePanelTrigger) => (
          <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
            <Icon name={I.QA} size="sm" aria-hidden="true" />
          </Button>
        ),
        default: () => (
          <p class="ui-text-muted p-3 text-sm whitespace-pre-line sm:max-w-72">{text}</p>
        ),
      }}
    </ResponsivePanel>
  )
}

function renderToggleRow(row: {
  id: string
  label: string
  helpTitle: string
  helpText: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div key={row.id} class="flex min-h-13 items-center justify-between gap-4 py-2.5">
      <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
        <label for={row.id}>{row.label}</label>
        {renderHelpButton(row.helpTitle, row.helpText)}
      </div>
      <input
        id={row.id}
        type="checkbox"
        class="toggle toggle-sm toggle-primary shrink-0"
        checked={row.checked}
        onChange={(event) => {
          if (event.target instanceof HTMLInputElement)
            row.onChange(event.target.checked)
        }}
      />
    </div>
  )
}

const PreferencesContent = defineComponent({
  name: 'PreferencesContent',

  props: {
    section: {
      type: Array as unknown as PropType<PreferenceSection | null>,
      default: null,
    },
  },

  emits: {
    'update:section': (_section: PreferenceSection) => true,
    'loggedOut': () => true,
  },

  setup(props, { emit }) {
    const mode = useDriveListMode()
    const browsing = useBrowsingPreferences()
    const search = useSearchPreferences()
    const debugMode = useDebugMode()
    const isDesktop = ref(false)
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
        return props.section[0]
      return isDesktop.value ? PREFERENCE_SECTIONS[0].id : null
    })

    function pick(section: PreferenceSection) {
      emit('update:section', section)
    }

    return () => {
      const showMenu = props.section === null

      return (
        <div class="relative flex flex-col gap-4 sm:min-h-0 sm:flex-1 sm:flex-row sm:gap-0">
          {/* 桌面端:始终显示左侧菜单,移动端:仅在 menu 层级显示 */}
          <nav
            aria-label="偏好设置分类"
            class={[
              'flex shrink-0 flex-col gap-1 sm:min-h-0 sm:w-44 sm:overflow-y-auto sm:px-3 sm:py-5',
              showMenu
                ? 'w-full'
                : 'hidden sm:flex',
            ]}
          >
            {PREFERENCE_SECTIONS.map(section => (
              <div key={section.id} class="flex flex-col gap-1">
                <button
                  type="button"
                  class={[
                    'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ease-[var(--ui-ease-standard)]',
                    display.value === section.id
                      ? section.id === 'player' && isDesktop.value
                        ? 'text-base-content hover:bg-base-content/5 font-medium'
                        : 'bg-base-content/10 hover:bg-base-content/15 text-base-content font-medium'
                      : 'text-base-content/60 hover:bg-base-content/5 hover:text-base-content',
                  ]}
                  aria-expanded={section.id === 'player' ? display.value === 'player' && isDesktop.value : undefined}
                  aria-current={display.value === section.id && section.id !== 'player' ? 'page' : undefined}
                  onClick={() => pick(isDesktop.value ? (section.desktop ?? section.target) : section.target)}
                >
                  <Icon name={ICONS[section.id]} class="text-base" />
                  <span>{section.label}</span>
                  <Icon name={I.RIGHT} class="text-base-content/40 ml-auto text-base sm:hidden" />
                </button>

                {section.id === 'player' && display.value === 'player' && isDesktop.value && (
                  <div class="ml-5 flex flex-col gap-1 pl-3">
                    {PLAYER_PREFERENCE_SECTIONS.map(child => (
                      <button
                        key={child.id}
                        type="button"
                        class={[
                          'cursor-pointer rounded-lg px-3 py-1.5 text-left text-sm transition-colors ease-[var(--ui-ease-standard)]',
                          props.section?.[0] === 'player' && props.section[1] === child.id
                            ? 'bg-base-content/10 hover:bg-base-content/15 text-base-content font-medium'
                            : 'text-base-content/60 hover:bg-base-content/5 hover:text-base-content',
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

          {/* 移动端 menu 层级不可见、section 层级显示;桌面端反之 */}
          <div
            class={[
              'flex-1 sm:min-h-0',
              display.value === 'player'
                ? 'sm:overflow-hidden'
                : 'sm:mr-2 sm:overflow-y-auto sm:pt-6 sm:pr-4 sm:pb-6 sm:pl-6 sm:[scrollbar-gutter:stable]',
              showMenu ? 'hidden sm:block' : 'block',
            ]}
          >
            {display.value === 'display' && (
              <div class="flex flex-col gap-7">
                <section aria-label="显示与浏览">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">显示</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <label class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <span class="min-w-0 flex-1">
                        <span class="text-base-content block text-sm">主题</span>
                      </span>
                      <span class="w-40 max-w-3/5 shrink-0">
                        <ThemeToggle />
                      </span>
                    </label>
                    <label class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <span class="min-w-0 flex-1">
                        <span class="text-base-content block text-sm">动画</span>
                      </span>
                      <span class="w-40 max-w-3/5 shrink-0">
                        <MotionPreferenceSelect />
                      </span>
                    </label>
                  </div>
                </section>
                <section aria-label="文件浏览">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">文件浏览</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <label class="flex min-h-13 items-center justify-between gap-4 py-2.5" for="drive-list-load-mode">
                      <span class="min-w-0 flex-1">
                        <span class="text-base-content block text-sm">加载方式</span>
                      </span>
                      <select
                        id="drive-list-load-mode"
                        aria-label="加载方式"
                        class="app-field-soft select select-sm w-40 max-w-3/5 shrink-0 appearance-none"
                        value={mode.value}
                        onChange={(event) => {
                          const target = event.currentTarget
                          if (target instanceof HTMLSelectElement && (target.value === 'pagination' || target.value === 'infinite'))
                            mode.value = target.value
                        }}
                      >
                        <option value="pagination">分页加载</option>
                        <option value="infinite">滚动无限加载</option>
                      </select>
                    </label>
                    {DRIVE_BROWSING_ROWS.map(row => renderToggleRow({
                      ...row,
                      checked: browsing[row.key].value,
                      onChange: checked => browsing[row.key].value = checked,
                    }))}
                  </div>
                </section>
                <section aria-label="官方文件浏览">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">官方文件浏览</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    {OFFICIAL_BROWSING_ROWS.map(row => renderToggleRow({
                      ...row,
                      checked: browsing[row.key].value,
                      onChange: checked => browsing[row.key].value = checked,
                    }))}
                  </div>
                </section>
                <section aria-label="播放页">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">播放页</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    {PLAYER_BROWSING_ROWS.map(row => renderToggleRow({
                      ...row,
                      checked: browsing[row.key].value,
                      onChange: checked => browsing[row.key].value = checked,
                    }))}
                  </div>
                </section>
              </div>
            )}

            {display.value === 'search' && (
              <div class="flex flex-col gap-7">
                <section aria-label="搜索历史">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">搜索历史</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
                        <label for="search-history-limit">保留条数</label>
                        <ResponsivePanel title="搜索历史帮助" placement="bottom-start">
                          {{
                            target: (trigger: ResponsivePanelTrigger) => (
                              <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                                <Icon name={I.QA} size="sm" aria-hidden="true" />
                              </Button>
                            ),
                            default: () => (
                              <p class="ui-text-muted p-3 text-sm sm:max-w-72">设为 0 不保留搜索历史。减少条数会删除较早的记录。</p>
                            ),
                          }}
                        </ResponsivePanel>
                      </div>
                      <Input
                        id="search-history-limit"
                        type="number"
                        min="0"
                        max={Number.MAX_SAFE_INTEGER}
                        step="1"
                        size="sm"
                        class="app-field-soft w-24 shrink-0"
                        value={search.limit.value}
                        onChange={(event) => {
                          const input = event.target as HTMLInputElement
                          if (input.value !== '' && input.validity.valid)
                            search.limit.value = input.valueAsNumber
                          input.value = String(search.limit.value)
                        }}
                      />
                    </div>
                  </div>
                </section>
              </div>
            )}

            {display.value === 'cache' && <CachePreferences />}

            {display.value === 'account' && (
              <AccountPreferences onLoggedOut={() => emit('loggedOut')} />
            )}

            {display.value === 'player' && props.section?.length === 1 && !isDesktop.value && (
              <nav aria-label="播放器偏好分类" class="flex flex-col gap-1">
                {PLAYER_PREFERENCE_SECTIONS.map(section => (
                  <button
                    key={section.id}
                    type="button"
                    class="text-base-content hover:bg-base-content/5 flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ease-[var(--ui-ease-standard)]"
                    onClick={() => pick(section.target)}
                  >
                    <Icon name={PLAYER_ICONS[section.id]} class="text-base" />
                    <span>{section.label}</span>
                    <Icon name={I.RIGHT} class="text-base-content/40 ml-auto text-base" />
                  </button>
                ))}
              </nav>
            )}

            {display.value === 'player' && (props.section?.length !== 1 || isDesktop.value) && (
              <PlayerPreferences
                tab={props.section?.[0] === 'player' ? (props.section[1] ?? 'play') : 'play'}
              />
            )}

            {display.value === 'about' && (
              <div class="flex flex-col gap-7">
                <section aria-label="应用信息">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">应用</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <span class="text-base-content min-w-0 flex-1 text-sm">{GM_info.script.name}</span>
                      <span class="ui-text-muted shrink-0 text-xs tabular-nums">
                        v
                        {PKG.version}
                      </span>
                    </div>
                  </div>
                </section>
                <section aria-label="调试">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">调试</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
                        <label for="debug-mode">调试模式</label>
                        <ResponsivePanel title="调试模式帮助" placement="bottom-start">
                          {{
                            target: (trigger: ResponsivePanelTrigger) => (
                              <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                                <Icon name={I.QA} size="sm" aria-hidden="true" />
                              </Button>
                            ),
                            default: () => (
                              <p class="ui-text-muted p-3 text-sm sm:max-w-72">开启后在文件列表显示番号提取结果，并在播放器进度条下方显示预览图采样状态。</p>
                            ),
                          }}
                        </ResponsivePanel>
                      </div>
                      <input
                        id="debug-mode"
                        type="checkbox"
                        class="toggle toggle-sm toggle-primary shrink-0"
                        checked={debugMode.value}
                        onChange={(event) => {
                          if (event.target instanceof HTMLInputElement)
                            debugMode.value = event.target.checked
                        }}
                      />
                    </div>
                  </div>
                </section>
                <section aria-label="播放内核">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">播放内核</h3>
                  <dl class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <div class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
                      <dt class="text-base-content min-w-0 flex-1 text-sm">Native</dt>
                      <dd class="ui-text-muted min-w-0 text-right text-xs">
                        浏览器内置
                      </dd>
                    </div>
                    {playerCoreMetadata.map(core => (
                      <div key={core.name} class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
                        <dt class="text-base-content min-w-0 flex-1 text-sm">{core.name}</dt>
                        <dd class="ui-text-muted max-w-full min-w-0 text-right text-xs">
                          <div class="break-all tabular-nums">
                            v
                            {core.version}
                          </div>
                          <div class="mt-1 flex flex-wrap items-baseline justify-end gap-x-1.5 gap-y-1">
                            <span>{core.upstream ? '上游提交' : 'Commit'}</span>
                            {core.commitUrl
                              ? (
                                  <a
                                    class="link font-mono"
                                    href={core.commitUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`${core.name} ${core.upstream ? '上游提交' : 'Commit'} ${core.commit.slice(0, 7)}`}
                                  >
                                    {core.commit.slice(0, 7)}
                                  </a>
                                )
                              : <code>{core.commit.slice(0, 7)}</code>}
                          </div>
                          {core.patched && <div class="mt-1">含本地补丁</div>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section aria-label="相关链接">
                  <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">相关链接</h3>
                  <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                    <a
                      class="-mx-3 flex min-h-13 items-center justify-between gap-4 rounded-t-xl px-3 py-2.5 text-sm transition-colors hover:bg-(--ui-field-muted) sm:rounded-t-lg"
                      href={PKG.homepage}
                      target="_blank"
                      title="GitHub 主页"
                    >
                      <span class="flex items-center gap-2">
                        <Icon name={I.GITHUB} class="text-base" aria-hidden="true" />
                        <span>GitHub 主页</span>
                      </span>
                      <Icon name={I.RIGHT} class="ui-text-muted text-base" aria-hidden="true" />
                    </a>
                    <a
                      class="-mx-3 flex min-h-13 items-center justify-between gap-4 px-3 py-2.5 text-sm transition-colors hover:bg-(--ui-field-muted)"
                      href={`${PKG.bugs.url}/new/choose`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="提交反馈"
                    >
                      <span class="flex items-center gap-2">
                        <Icon name={I.FEEDBACK} class="text-base" aria-hidden="true" />
                        <span>提交反馈</span>
                      </span>
                      <Icon name={I.RIGHT} class="ui-text-muted text-base" aria-hidden="true" />
                    </a>
                    <a
                      class="-mx-3 flex min-h-13 items-center justify-between gap-4 rounded-b-xl px-3 py-2.5 text-sm transition-colors hover:bg-(--ui-field-muted) sm:rounded-b-lg"
                      href={PKG.funding}
                      target="_blank"
                      title="赞助"
                    >
                      <span class="flex items-center gap-2">
                        <Icon name={I.SPONSOR} class="text-base" aria-hidden="true" />
                        <span>赞助</span>
                      </span>
                      <Icon name={I.RIGHT} class="ui-text-muted text-base" aria-hidden="true" />
                    </a>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      )
    }
  },
})

export default PreferencesContent
