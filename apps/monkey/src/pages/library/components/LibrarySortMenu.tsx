import { onClickOutside, useEventListener } from '@vueuse/core'
import { computed, defineComponent, nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { I, Icon } from '@/icons'
import { focusOpenListbox, handleListboxMenuKeydown, handleListboxTriggerKeydown } from '../listboxKeyboard'
import { LIBRARY_SORT_OPTIONS, librarySortLabel } from '../model'
import { readLibraryRouteState, setLibraryRouteSort } from '../routeState'

export default defineComponent({
  name: 'LibrarySortMenu',
  setup() {
    const route = useRoute()
    const router = useRouter()
    const routeState = computed(() => readLibraryRouteState(route))
    const sortLabel = computed(() => librarySortLabel(routeState.value.sort))
    const sortOpen = ref(false)
    const sortWrapRef = ref<HTMLElement>()
    onClickOutside(sortWrapRef, () => sortOpen.value = false)
    useEventListener(window, 'keydown', (event) => {
      if (event.key === 'Escape')
        sortOpen.value = false
    })

    return () => (
      <div
        class="lib-flt lib-sortwrap"
        ref={sortWrapRef}
        data-listbox-root=""
        onFocusout={(event: FocusEvent) => {
          if (event.relatedTarget instanceof Node && !sortWrapRef.value?.contains(event.relatedTarget))
            sortOpen.value = false
        }}
      >
        <button
          type="button"
          class={['lib-icon-btn lib-sortbtn', sortOpen.value && 'is-open']}
          data-action="lib-sort-menu"
          data-listbox-trigger=""
          data-menu="sort"
          aria-haspopup="listbox"
          aria-expanded={sortOpen.value}
          aria-label={`排序：${sortLabel.value}`}
          title={`排序：${sortLabel.value}`}
          onClick={(event) => {
            const opening = !sortOpen.value
            sortOpen.value = opening
            if (opening) {
              const root = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-listbox-root]')
              void nextTick(() => focusOpenListbox(root))
            }
          }}
          onKeydown={handleListboxTriggerKeydown}
        >
          <Icon name={I.SORT} size="sm" aria-hidden="true" />
          <span>{sortLabel.value}</span>
        </button>
        {sortOpen.value && (
          <div
            class="lib-flt-pop lib-flt-pop--right"
            role="listbox"
            aria-label="排序"
            data-listbox-menu=""
            onKeydown={handleListboxMenuKeydown}
          >
            {LIBRARY_SORT_OPTIONS.map(option => (
              <button
                type="button"
                key={option.value}
                class={['lib-flt-opt', routeState.value.sort === option.value && 'is-on']}
                role="option"
                aria-selected={routeState.value.sort === option.value}
                data-action="lib-sort"
                data-val={option.value}
                onClick={(event) => {
                  const scope = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-app-library-scroll]')
                  sortOpen.value = false
                  void setLibraryRouteSort(router, option.value).then(() => {
                    scope?.querySelector<HTMLButtonElement>('[data-menu="sort"]')?.focus({ preventScroll: true })
                  })
                }}
              >
                <Icon name={I.APPLY} size="xs" aria-hidden="true" />
                <span class="lib-flt-opt__label">{option.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    )
  },
})
