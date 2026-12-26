import { defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { openLibraryRouteViewAll, readLibraryRouteState, setLibraryRouteFilter } from '../routeState'

const categories = [
  ['all', '首页'],
  ['movie', '电影'],
  ['tv', '电视剧'],
  ['anime', '动漫'],
  ['jav', '番号'],
  ['favorites', '收藏'],
] as const

export default defineComponent({
  name: 'LibraryCategoryNav',
  setup() {
    const route = useRoute()
    const router = useRouter()

    function select(value: typeof categories[number][0]) {
      if (value === 'favorites')
        return openLibraryRouteViewAll(router, value)
      if (route.query.profileFrom || route.query.searchFrom)
        return router.push({ name: 'library', query: value === 'all' ? {} : { cat: value } })
      return setLibraryRouteFilter(router, { query: '', category: value, tag: 'all', genre: 'all', refinements: undefined })
    }

    return () => {
      const state = readLibraryRouteState(route)
      const active = state.query || (state.view && state.view !== 'favorites') ? undefined : state.view ?? state.category
      return (
        <nav class="lib-category-nav" aria-label="影库分类">
          {categories.map(([value, label]) => (
            <button
              key={value}
              type="button"
              data-category={value}
              aria-current={active === value ? 'page' : undefined}
              onClick={() => void select(value)}
            >
              {label}
            </button>
          ))}
        </nav>
      )
    }
  },
})
