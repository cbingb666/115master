import { defineComponent, inject } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import SearchPalette from './SearchPalette'

export default defineComponent({
  name: 'GlobalSearchDialog',
  setup() {
    const search = useGlobalSearch(inject(routerKey, applicationRouter))
    return () => <SearchPalette search={search} />
  },
})
