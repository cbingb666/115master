import type { Router } from 'vue-router'
import { computed, ref } from 'vue'
import { isNavigationFailure, NavigationFailureType } from 'vue-router'
import { requestDriveListFocus } from '@/app/driveListFocus'
import { router as applicationRouter } from '@/app/router'
import { useSearchPreferences } from '@/hooks/useSearchPreferences'
import { searchFilters, searchIssue } from '@/utils/searchFilters'
import { encodeTagIds } from '@/utils/tagFilter'

const { history } = useSearchPreferences()

function editor() {
  const show = ref(false)
  const word = ref('')
  const filters = ref(searchFilters())
  const error = ref('')
  const pending = ref(false)
  const command = ref<string>()
  const filtered = computed(() => {
    const value = filters.value
    return value.cid !== '0' || !!value.type || !!value.suffix || !!value.date || value.star || value.tags.length > 0
  })
  return { show, word, filters, error, pending, command, filtered }
}

function bind(state: ReturnType<typeof editor>, router: Router) {
  const { show, word, filters, error, pending, command, filtered } = state
  function reset(entry?: string) {
    const route = router.currentRoute.value
    const searching = route.name === 'drive' && route.params.area === 'search'
    word.value = searching && typeof route.query.keyword === 'string' ? route.query.keyword : ''
    filters.value = searching
      ? searchFilters(route.query, typeof route.params.cid === 'string' ? route.params.cid : '0')
      : searchFilters()
    error.value = ''
    command.value = entry
  }

  function open(entry?: string) {
    reset(entry)
    show.value = true
  }

  function close() {
    show.value = false
  }

  function change(value: string) {
    word.value = value
    error.value = ''
  }

  async function submit(input = word.value) {
    const value = input.trim()
    if (pending.value || (!value && !filtered.value))
      return false
    const current = { ...filters.value, tags: encodeTagIds(filters.value.tags) }
    error.value = searchIssue({ ...current, keyword: value })
    if (error.value)
      return false
    pending.value = true
    try {
      const failure = await router.push({
        path: `/drive/search/${current.cid}`,
        query: {
          ...(value && { keyword: value }),
          ...(current.type && { type: current.type }),
          ...(current.suffix && { suffix: current.suffix }),
          ...(current.tags && { tags: current.tags }),
          ...(current.date && { date: current.date }),
          ...(current.star && { star: '1' }),
          page: '1',
        },
      })
      if (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) {
        error.value = '未能打开搜索结果，请重试'
        return false
      }
      word.value = value
      if (value)
        history.value = [value, ...history.value.filter(item => item !== value)]
      close()
      requestDriveListFocus(router.currentRoute.value.fullPath)
      return true
    }
    catch {
      error.value = '未能打开搜索结果，请重试'
      return false
    }
    finally {
      pending.value = false
    }
  }

  function removeHistory(value: string) {
    history.value = history.value.filter(item => item !== value)
  }

  function clearHistory() {
    history.value = []
  }
  return { ...state, history, reset, open: () => open(), openCommand: (entry = '@') => open(entry), close, change, submit, removeHistory, clearHistory }
}

const global = editor()

export function createSearch(router = applicationRouter) {
  return bind(editor(), router)
}

export function useGlobalSearch(router = applicationRouter) {
  return bind(global, router)
}
