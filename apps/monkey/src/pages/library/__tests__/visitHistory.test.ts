import { describe, expect, it } from 'vitest'
import { effectScope } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { libraryFilmTarget, libraryProfileTarget, readLibraryRouteState, returnFromLibraryProfile, setLibraryRouteFilter, setLibraryRouteSearch, setLibraryRouteSort } from '../routeState'
import { createLibraryVisitHistory } from '../visitHistory'

async function withLibrary(run: (router: ReturnType<typeof createRouter>, visits: ReturnType<typeof createLibraryVisitHistory>) => Promise<void>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'library', path: '/library', component: {} },
      { name: 'library-film', path: '/library/film/:mediaKey', component: {} },
      { name: 'drive', path: '/drive/:area?', component: {} },
      { name: 'video', path: '/video/:pickCode', component: {} },
    ],
  })
  await router.push('/library')
  const scope = effectScope()
  try {
    const visits = scope.run(() => createLibraryVisitHistory(router))!
    let top = 350
    scope.run(() => visits.attach(() => ({ top, rails: {}, results: { mode: 'infinite', size: 30, batch: 3 } })))
    let active = visits.active.value
    const remove = router.afterEach(() => {
      if (active !== visits.active.value) {
        active = visits.active.value
        top = active?.position?.top ?? 0
      }
    })
    try {
      await run(router, visits)
    }
    finally {
      remove()
    }
  }
  finally {
    scope.stop()
  }
}

function navigation(router: ReturnType<typeof createRouter>) {
  return new Promise<string>((resolve) => {
    const remove = router.afterEach((to) => {
      remove()
      resolve(to.fullPath)
    })
  })
}

describe('library visit history', () => {
  it('restores the original visit on back and opens a fresh visit for a new route or filter', async () => {
    await withLibrary(async (router, visits) => {
      await router.push('/library?panel=results')
      await router.replace('/library')
      await router.push('/library?cat=movie')
      expect(visits.active.value?.position).toBeUndefined()

      const returned = navigation(router)
      router.back()
      expect(await returned).toBe('/library')
      expect(visits.active.value?.position).toMatchObject({ top: 350, results: { mode: 'infinite', size: 30, batch: 3 } })

      await router.push('/drive/recent')
      await router.push('/library')
      expect(visits.active.value?.position).toBeUndefined()
    })
  })

  it('searches across categories and restores the filtered source visit when cleared', async () => {
    await withLibrary(async (router, visits) => {
      await router.push('/library?cat=jav&genre=旅行')
      const source = router.currentRoute.value.fullPath
      const visit = visits.active.value
      await setLibraryRouteSearch(router, 'S02E03')
      expect(readLibraryRouteState(router.currentRoute.value)).toMatchObject({ query: 'S02E03', category: 'all', genre: 'all' })
      await setLibraryRouteSearch(router, '演员')
      const returned = navigation(router)
      await setLibraryRouteSearch(router, '')
      expect(await returned).toBe(source)
      expect(visits.active.value).toBe(visit)
    })
  })

  it('returns to the same detail visit and version after editing a search', async () => {
    await withLibrary(async (router, visits) => {
      await router.push(libraryFilmTarget('movie:one', '/library', '42'))
      const detail = router.currentRoute.value.fullPath
      const visit = visits.active.value
      await setLibraryRouteSearch(router, '星')
      expect(router.currentRoute.value.name).toBe('library')
      expect(router.currentRoute.value.query).toEqual({ q: '星', searchFrom: detail })
      await setLibraryRouteSearch(router, '星际')
      const returned = navigation(router)
      await setLibraryRouteSearch(router, '')
      expect(await returned).toBe(detail)
      expect(visits.active.value).toBe(visit)
    })
  })

  it.each(['in-page return', 'browser back'])('restores the detail and original list after profile edits via %s', async (method) => {
    await withLibrary(async (router, visits) => {
      const list = router.currentRoute.value.fullPath
      await router.push(libraryFilmTarget('jav:one', list, '42'))
      const detail = router.currentRoute.value.fullPath
      const visit = visits.active.value
      expect(router.currentRoute.value.query.file).toBe('42')
      await router.push(libraryProfileTarget(router.currentRoute.value, 'jav', 'actor', 'name:夏川'))
      await setLibraryRouteSort(router, 'title')
      await setLibraryRouteFilter(router, { refinements: { actor: ['name:夏川'], genres: ['剧情', '自然'], genreMatch: 'all' } })
      await setLibraryRouteFilter(router, { genre: '旅行' })
      expect(readLibraryRouteState(router.currentRoute.value)).toMatchObject({
        category: 'jav',
        genre: '旅行',
        sort: 'title',
        refinements: { actor: ['name:夏川'] },
      })
      const returned = navigation(router)
      if (method === 'in-page return')
        returnFromLibraryProfile(router, router.currentRoute.value.query.profileFrom)
      else
        router.back()
      expect(await returned).toBe(detail)
      expect(visits.active.value).toBe(visit)
      const prior = navigation(router)
      router.back()
      expect(await prior).toBe(list)
    })
  })

  it('returns from related details and library playback to the recorded source', async () => {
    await withLibrary(async (router, visits) => {
      await router.push({ name: 'library-film', params: { mediaKey: 'A' }, query: { from: '/library' } })
      const detail = router.currentRoute.value.fullPath
      await router.push({ name: 'library-film', params: { mediaKey: 'B' }, query: { from: '/library' } })
      const related = router.currentRoute.value.fullPath
      await router.push({ name: 'video', params: { pickCode: '1' }, state: { libraryPlayback: true } })
      await router.replace({ name: 'video', params: { pickCode: '2' } })

      const played = navigation(router)
      expect(visits.backToSource()).toBe(true)
      expect(await played).toBe(related)
      const previousDetail = navigation(router)
      router.back()
      expect(await previousDetail).toBe(detail)

      const home = navigation(router)
      expect(visits.backToSource('/library')).toBe(true)
      expect(await home).toBe('/library')
      expect(visits.active.value?.position?.top).toBe(350)
      await router.push('/drive/recent')
      await router.push('/video/3')
      expect(visits.backToSource()).toBe(false)
    })
  })

  it('restores via the sidebar within the account and discards both snapshots and return links when the account changes', async () => {
    await withLibrary(async (router, visits) => {
      await router.push('/drive/recent')
      await router.push(visits.sidebarTarget(true))
      expect(router.currentRoute.value.fullPath).toBe('/library?panel=results&panelTab=issues')
      expect(visits.active.value?.position?.top).toBe(350)

      await router.push('/drive/recent')
      await router.push(visits.sidebarTarget(false))
      expect(router.currentRoute.value.fullPath).toBe('/library')
      expect(visits.active.value?.position?.top).toBe(350)

      await router.push({ name: 'video', params: { pickCode: '1' }, state: { libraryPlayback: true } })
      visits.discardAccountVisits()
      expect(visits.backToSource()).toBe(false)
      const returned = navigation(router)
      router.back()
      await returned
      expect(visits.active.value?.position).toBeUndefined()
    })
  })
})
