import { defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { buildLibraryRouteQuery, DEFAULT_LIBRARY_ROUTE_STATE } from '../routeState'
import { libraryNavigationCategory, libraryVisitHistory } from '../visitHistory'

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
  emits: ['reselect'],
  setup(_, { emit }) {
    const route = useRoute()
    const router = useRouter()

    function select(value: typeof categories[number][0]) {
      if (libraryNavigationCategory(route.query) === value) {
        emit('reselect')
        return
      }
      const query = buildLibraryRouteQuery(route.query, DEFAULT_LIBRARY_ROUTE_STATE)
      delete query.profileFrom
      delete query.seriesFor
      const stored = libraryVisitHistory(router)?.categoryQuery(value)
      const target = stored ?? (value === 'favorites' ? { view: value } : value === 'all' ? {} : { cat: value })
      return router.push({ name: 'library', query: { ...query, ...target }, hash: route.hash })
    }

    return () => {
      const active = libraryNavigationCategory(route.query)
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
