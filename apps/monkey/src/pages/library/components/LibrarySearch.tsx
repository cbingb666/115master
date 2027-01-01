import { isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { useEventListener } from '@vueuse/core'
import { defineComponent, inject, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { I, Icon } from '@/icons'
import { setLibraryRouteSearch } from '../routeState'
import { librarySearchFocusKey } from '../state'

export default defineComponent({
  name: 'LibrarySearch',
  props: {
    query: { type: String, required: true },
    searching: Boolean,
  },
  emits: { search: (_open: boolean) => true },
  setup(props, { emit }) {
    const router = useRouter()
    const field = ref<HTMLInputElement>()
    const trigger = ref<HTMLButtonElement>()
    const restoreSearchFocus = inject(librarySearchFocusKey, ref<'input' | 'trigger'>())

    onMounted(() => {
      if (restoreSearchFocus.value === 'input')
        emit('search', true)
      void restoreFocus()
    })

    function search() {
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
      if (query.trim()) {
        if (router.currentRoute.value.name === 'library-film')
          restoreSearchFocus.value = 'input'
        void setLibraryRouteSearch(router, query)
      }
      else {
        clearSearch()
      }
    }

    function cancelSearch() {
      restoreSearchFocus.value = 'trigger'
      if (props.query)
        void setLibraryRouteSearch(router, '')
      emit('search', false)
    }

    async function restoreFocus() {
      await nextTick()
      const target = restoreSearchFocus.value
      if (!target || !field.value?.isConnected)
        return
      const choices = target === 'input' ? [field.value, trigger.value] : [trigger.value, field.value]
      choices.find(element => element?.getClientRects().length)?.focus({ preventScroll: true })
      restoreSearchFocus.value = undefined
    }

    // 返回箭头和浏览器后退都不经过取消按钮，回到同一分类时也要退出搜索。
    watch(router.currentRoute, (to, from) => {
      if (from.name !== 'library' || !from.query.q || to.query.q)
        return
      if (to.name === 'library' && restoreSearchFocus.value !== 'input')
        emit('search', false)
      if (from.query.searchFrom === to.fullPath && (to.name === 'library' || to.name === 'library-film'))
        restoreSearchFocus.value ??= 'trigger'
    }, { flush: 'sync' })

    watch([() => props.query, restoreSearchFocus], ([query]) => {
      if (!query && (router.currentRoute.value.name !== 'library-film' || restoreSearchFocus.value === 'trigger'))
        void restoreFocus()
    }, { flush: 'post' })

    useEventListener(window, 'keydown', (event) => {
      if (event.defaultPrevented || isUnresolvedShortcut(event) || field.value?.closest('[inert]') || document.querySelector('dialog[open]'))
        return
      const target = event.composedPath()[0]
      if (event.key === '/' && !event.ctrlKey && !event.altKey && !event.metaKey
        && !(target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [data-ui-popup]'))) {
        event.preventDefault()
        search()
      }
      if (event.key === 'Escape' && props.searching) {
        event.preventDefault()
        cancelSearch()
      }
    })

    watch(() => router.currentRoute.value.query.cat, () => {
      // 清空关键词会回到搜索前的分类，仍要允许接着输入。
      if (restoreSearchFocus.value !== 'input')
        emit('search', false)
    })

    return () => (
      <>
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
            onFocus={() => restoreSearchFocus.value !== 'trigger' && emit('search', true)}
            onClick={() => emit('search', true)}
            onInput={updateSearch}
            onCompositionend={updateSearch}
          />
          {props.query && <button class="lib-search__clear" type="button" aria-label="清除搜索" onClick={clearSearch}>×</button>}
        </label>
        {props.searching && <button type="button" data-library-cancel-search="" onClick={cancelSearch}>取消</button>}
        <button ref={trigger} type="button" class="lib-icon-btn lib-home-header__search" aria-label="搜索" onClick={search}><Icon name={I.SEARCH} size="md" aria-hidden="true" /></button>
      </>
    )
  },
})
