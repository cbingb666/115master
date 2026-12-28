import type { IconValue } from '@/icons'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, inject, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { mobileNavigationKey } from '@/components/Sider/mobileNavigation'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { resolveStandaloneTheme } from '@/utils/theme'
import { userSettings } from '@/utils/userSettings'
import { setLibraryRouteSearch } from '../routeState'
import { libraryUi, toggleLibraryImmersive } from '../state'

export default defineComponent({
  name: 'LibraryHomeHeader',
  props: {
    query: { type: String, required: true },
    tight: Boolean,
    searching: Boolean,
    featured: Boolean,
  },
  emits: { search: (_open: boolean) => true },
  setup(props, { emit, slots }) {
    const router = useRouter()
    const data = useMediaLibraryStore()
    const navigation = inject(mobileNavigationKey, undefined)
    const preferences = usePreferencesDialog()
    const panel = ref<HTMLDialogElement>()
    const field = ref<HTMLInputElement>()
    const trigger = ref<HTMLButtonElement>()
    const more = ref<HTMLButtonElement>()
    const restoreSearchFocus = ref<'input' | 'trigger'>()
    const dark = ref(resolveStandaloneTheme() === 'dark')
    const immersiveLabel = computed(() => libraryUi.immersive ? '退出沉浸模式' : '进入沉浸模式')

    function search() {
      panel.value?.close()
      emit('search', true)
      void nextTick(() => field.value?.focus())
    }

    function clearSearch() {
      restoreSearchFocus.value = 'input'
      emit('search', true)
      if (props.query)
        void setLibraryRouteSearch(router, '')
    }

    function updateSearch(event: Event) {
      if ((event as InputEvent).isComposing)
        return
      const query = (event.target as HTMLInputElement).value
      if (query.trim())
        void setLibraryRouteSearch(router, query)
      else
        clearSearch()
    }

    function openOptions() {
      dark.value = resolveStandaloneTheme() === 'dark'
      panel.value?.showModal()
    }

    function cancelSearch() {
      restoreSearchFocus.value = 'trigger'
      if (props.query)
        void setLibraryRouteSearch(router, '')
      emit('search', false)
    }

    watch([() => props.query, restoreSearchFocus], async ([query, target]) => {
      if (query || !target)
        return
      restoreSearchFocus.value = undefined
      await nextTick()
      const choices = target === 'input' ? [field.value, trigger.value, more.value] : [trigger.value, more.value]
      choices.find(element => element?.getClientRects().length)?.focus({ preventScroll: true })
    }, { flush: 'post' })

    useEventListener(window, 'keydown', (event) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]'))
        return
      if (event.key === '/' && !event.ctrlKey && !event.altKey && !event.metaKey
        && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]'))) {
        event.preventDefault()
        search()
      }
      if (event.key === 'Escape' && props.searching) {
        event.preventDefault()
        cancelSearch()
      }
    })

    function theme() {
      dark.value = resolveStandaloneTheme() !== 'dark'
      userSettings.value.theme = dark.value ? 'dark' : 'light'
    }

    watch(() => router.currentRoute.value.query.cat, () => {
      // 清空关键词会回到搜索前的分类，仍要允许接着输入。
      if (restoreSearchFocus.value !== 'input')
        emit('search', false)
    })

    function option(label: string, icon: IconValue, action: () => void, attrs = {}) {
      return (
        <button
          type="button"
          {...attrs}
          onClick={() => {
            panel.value?.close()
            action()
          }}
        >
          <Icon name={icon} size="sm" aria-hidden="true" />
          {label}
        </button>
      )
    }

    return () => (
      <header
        class="lib-toolbar lib-home-header"
        data-app-library-toolbar=""
        data-featured={props.featured ? '' : undefined}
        data-mode="home"
        data-scrolled={props.tight && !props.searching ? (props.featured ? 'featured' : 'list') : undefined}
        data-searching={props.searching ? '' : undefined}
      >
        {slots.navigation?.()}
        <div class="lib-home-header__tools">
          {slots.sort?.()}
          <label class="lib-search">
            <Icon name={I.SEARCH} size="sm" aria-hidden="true" />
            <input
              id="libSearchInput"
              type="search"
              aria-label="搜索影库"
              autocomplete="off"
              spellcheck={false}
              placeholder="搜索影片、演员、文件名"
              ref={field}
              value={props.query}
              onFocus={() => emit('search', true)}
              onInput={updateSearch}
              onCompositionend={updateSearch}
            />
            {props.query && <button class="lib-search__clear" type="button" aria-label="清除搜索" onClick={clearSearch}>×</button>}
          </label>
          {props.searching && <button type="button" data-library-cancel-search="" onClick={cancelSearch}>取消</button>}
          <button ref={trigger} type="button" class="lib-home-header__search" aria-label="搜索" onClick={search}><Icon name={I.SEARCH} size="md" aria-hidden="true" /></button>
          <button type="button" data-action="toggle-immersive" aria-label={immersiveLabel.value} aria-pressed={libraryUi.immersive} onClick={toggleLibraryImmersive}>
            <Icon name={libraryUi.immersive ? I.LIBRARY_EXIT_IMMERSIVE : I.LIBRARY_IMMERSIVE} size="md" aria-hidden="true" />
          </button>
          <button type="button" class="lib-home-header__theme" aria-label="切换主题" onClick={theme}><Icon name={I.THEME_LIGHT} size="md" aria-hidden="true" /></button>
          <button type="button" ref={more} class="lib-home-header__more" aria-label="更多选项" aria-haspopup="dialog" aria-controls="lib-home-options" onClick={openOptions}>
            <Icon name={I.MORE} size="md" aria-hidden="true" />
          </button>
        </div>
        <dialog
          ref={panel}
          id="lib-home-options"
          class="lib-home-options"
          aria-labelledby="lib-home-options-title"
          onClick={(event) => {
            if (event.target === panel.value)
              panel.value?.close()
          }}
        >
          <section>
            <header>
              <h2 id="lib-home-options-title">影库</h2>
              <button type="button" aria-label="关闭" onClick={() => panel.value?.close()}><Icon name={I.CLOSE} size="sm" /></button>
            </header>
            {props.searching && navigation && !libraryUi.immersive && option('导航菜单', I.MENU, () => navigation.value = true)}
            {props.tight && option('搜索影库', I.SEARCH, search, { 'data-search': '' })}
            {option('列表偏好', I.SETTINGS, () => preferences(['library']), { 'data-action': 'open-prefs' })}
            {option('扫描与匹配', I.MEDIA_LIBRARY, () => data.openPanel('home', more.value), { 'data-action': 'open-panel' })}
            {option(dark.value ? '浅色模式' : '深色模式', I.THEME_LIGHT, theme)}
            {option(immersiveLabel.value, I.LIBRARY_IMMERSIVE, toggleLibraryImmersive)}
            {option('全部文件', I.LIBRARY_FOLDER, () => { void router.push({ name: 'drive' }) })}
          </section>
        </dialog>
      </header>
    )
  },
})
