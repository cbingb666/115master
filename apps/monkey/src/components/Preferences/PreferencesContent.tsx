import type { PropType } from 'vue'
import type {
  PlayerPreferenceSection,
  PreferenceSection,
  PreferenceSectionRoot,
} from './sections'
import type { IconValue } from '@/icons'
import { GM_info } from '$'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import PKG from '@/../package.json'
import ThemeToggle from '@/components/ThemeToggle'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { I, Icon } from '@/icons'
import AccountPreferences from './AccountPreferences'
import PlayerPreferences from './PlayerPreferences'
import { PLAYER_PREFERENCE_SECTIONS, PREFERENCE_SECTIONS } from './sections'

const ICONS = {
  account: I.ACCOUNT,
  appearance: I.THEME_LIGHT,
  files: I.LIST,
  player: I.PLAY,
  about: I.ABOUT,
} satisfies Record<PreferenceSectionRoot, IconValue>

const PLAYER_ICONS = {
  play: I.PLAY,
  shortcuts: I.SHORTCUTS,
} satisfies Record<PlayerPreferenceSection, IconValue>

const DESKTOP_MQ = '(min-width: 640px)'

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
                        ? 'text-base-content font-medium'
                        : 'bg-base-content/10 text-base-content font-medium'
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
                            ? 'bg-base-content/10 text-base-content font-medium'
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
                : 'sm:overflow-y-auto sm:p-6',
              showMenu ? 'hidden sm:block' : 'block',
            ]}
          >
            {display.value === 'appearance' && (
              <section aria-label="外观">
                <label class="flex max-w-xs flex-col gap-2">
                  <span class="text-base-content text-sm font-medium">主题</span>
                  <ThemeToggle />
                </label>
              </section>
            )}

            {display.value === 'files' && (
              <label class="flex max-w-xs flex-col gap-2" for="drive-list-load-mode">
                <span class="text-base-content text-sm font-medium">加载方式</span>
                <select
                  id="drive-list-load-mode"
                  class="app-field-soft select select-sm w-full appearance-none"
                  value={mode.value}
                  onChange={event => mode.value = (event.target as HTMLSelectElement).value as typeof mode.value}
                >
                  <option value="pagination">分页加载</option>
                  <option value="infinite">滚动无限加载</option>
                </select>
              </label>
            )}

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
              <div class="flex flex-col gap-4 text-sm">
                <div>
                  <h3 class="text-base-content font-medium">{GM_info.script.name}</h3>
                  <p class="text-base-content/60 mt-1 text-xs">
                    v
                    {PKG.version}
                  </p>
                </div>
                <div class="flex flex-col gap-2">
                  <a
                    class="hover:bg-base-content/10 flex items-center justify-between rounded-lg bg-(--ui-field-surface) px-3 py-2"
                    href={PKG.homepage}
                    target="_blank"
                    title="GitHub 主页"
                  >
                    <span class="flex items-center gap-2">
                      <Icon name={I.GITHUB} class="text-base" />
                      <span>GitHub 主页</span>
                    </span>
                    <Icon name={I.RIGHT} class="text-base-content/40 text-base" />
                  </a>
                  <a
                    class="hover:bg-base-content/10 flex items-center justify-between rounded-lg bg-(--ui-field-surface) px-3 py-2"
                    href={PKG.funding}
                    target="_blank"
                    title="赞助"
                  >
                    <span class="flex items-center gap-2">
                      <Icon name={I.SPONSOR} class="text-base" />
                      <span>赞助</span>
                    </span>
                    <Icon name={I.RIGHT} class="text-base-content/40 text-base" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )
    }
  },
})

export default PreferencesContent
