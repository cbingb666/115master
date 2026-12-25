// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { router } from '@/app/router'
import { userSettings, UserSettings } from '@/utils/userSettings'
import { createSearch, useGlobalSearch } from '../index'

vi.mock('@/app/router', () => ({
  router: createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'drive', path: '/drive/:area?/:cid?', component: {} }],
  }),
}))

const search = useGlobalSearch()

beforeEach(async () => {
  await router.push('/drive/42')
  userSettings.value.searchHistoryLimit = 10
  search.close()
  search.clearHistory()
  search.open()
})

it('submits combined filters to a directory search and restores them from the URL', async () => {
  search.change('  旅行  ')
  search.filters.value = { cid: '42', type: '4', suffix: 'mp4', tags: ['b', 'a'], date: '2026-10', star: false }
  expect(await search.submit()).toBe(true)
  expect(router.currentRoute.value.path).toBe('/drive/search/42')
  expect(router.currentRoute.value.query).toEqual({ keyword: '旅行', type: '4', suffix: 'mp4', tags: 'a,b', date: '2026-10', page: '1' })
  search.change('旧草稿')
  search.open()
  expect(search.word.value).toBe('旅行')
  expect(search.filters.value).toEqual({ cid: '42', type: '4', suffix: 'mp4', tags: ['a', 'b'], date: '2026-10', star: false })
})

it('allows filters without a keyword and does not add an empty history item', async () => {
  search.filters.value.date = '2026-10'
  expect(await search.submit()).toBe(true)
  expect(router.currentRoute.value.query).toEqual({ date: '2026-10', page: '1' })
  expect(search.history.value).toEqual([])
})

it('keeps the selected history keyword consistent with the actual search', async () => {
  search.change('旧关键词')
  await search.submit('会议记录')
  expect(search.word.value).toBe('会议记录')
  expect(search.history.value).toEqual(['会议记录'])
  search.open()
  expect(search.word.value).toBe('会议记录')
})

it('does not submit an empty search or close on a navigation failure', async () => {
  expect(await search.submit()).toBe(false)
  search.change('旅行')
  const push = vi.spyOn(router, 'push').mockRejectedValueOnce(new Error('导航失败'))
  expect(await search.submit()).toBe(false)
  expect(search.show.value).toBe(true)
  expect(search.error.value).toBeTruthy()
  expect(search.history.value).toEqual([])
  push.mockRestore()
})

it('normalizes filters from shared URLs and rejects invalid dates or extensions', async () => {
  await router.push('/drive/search/42?keyword=旅行&type=4&suffix=.MP4&date=2026-02-31&star=anything&tags=b,a,b')
  search.open()
  expect(search.filters.value).toEqual({ cid: '42', type: '4', suffix: 'mp4', date: '', star: false, tags: ['a', 'b'] })
  await router.push('/drive/search/42?date=2024-02-29&suffix=mp4,pdf')
  search.open()
  expect(search.filters.value.date).toBe('2024-02-29')
  expect(search.filters.value.suffix).toBe('')
})

it.each([{ type: '4' }, { suffix: 'mp4' }, { cid: '42' }])('rejects unsupported standalone filters: %j', async (filters) => {
  Object.assign(search.filters.value, filters)
  expect(await search.submit()).toBe(false)
  expect(search.show.value).toBe(true)
  expect(search.error.value).toContain('关键词')
})

it('directs users to the favorites sidebar when search includes a favorites filter', async () => {
  search.change('video')
  search.filters.value.star = true
  expect(await search.submit()).toBe(false)
  expect(search.show.value).toBe(true)
  expect(search.error.value).toContain('请从侧栏「收藏」查看收藏文件')
  expect(search.history.value).toEqual([])
})

it('keeps result-page drafts independent while sharing recent searches', async () => {
  const inline = createSearch(router)
  inline.open()
  inline.change('结果页草稿')
  inline.filters.value.type = '4'
  search.open()
  search.change('弹窗草稿')
  expect(inline.word.value).toBe('结果页草稿')
  expect(inline.filters.value.type).toBe('4')
  expect(await inline.submit()).toBe(true)
  expect(search.word.value).toBe('弹窗草稿')
  expect(search.show.value).toBe(true)
  expect(search.history.value).toEqual(['结果页草稿'])
})

it('refreshes a closed result-page editor from the current URL without opening it', async () => {
  const inline = createSearch(router)
  inline.change('未提交草稿')
  await router.push('/drive/search/42?keyword=旅行&type=2&tags=travel')
  inline.reset()
  expect(inline.show.value).toBe(false)
  expect(inline.word.value).toBe('旅行')
  expect(inline.filters.value.type).toBe('2')
  expect(inline.filters.value.tags).toEqual(['travel'])
})

it('stores recent searches with preferences, respects the limit and trims immediately', async () => {
  userSettings.value.searchHistoryLimit = 2
  await search.submit('一')
  await search.submit('二')
  await search.submit('三')
  await search.submit('二')
  expect(search.history.value).toEqual(['二', '三'])
  expect(new UserSettings().value.searchHistory).toEqual(['二', '三'])
  expect(new UserSettings().value.searchHistoryLimit).toBe(2)
  expect(localStorage.getItem('115Master_search_history')).toBeNull()
  userSettings.value.searchHistoryLimit = 1
  expect(search.history.value).toEqual(['二'])
  userSettings.value.searchHistoryLimit = 0
  expect(search.history.value).toEqual([])
  expect(await search.submit('四')).toBe(true)
  expect(new UserSettings().value.searchHistory).toEqual([])
})

it('persists history deletion and clearing with preferences', async () => {
  await search.submit('一')
  await search.submit('二')
  search.removeHistory('一')
  expect(new UserSettings().value.searchHistory).toEqual(['二'])
  search.clearHistory()
  expect(new UserSettings().value.searchHistory).toEqual([])
})

it('supports retaining more than ten searches', async () => {
  userSettings.value.searchHistoryLimit = 12
  for (let index = 0; index < 13; index++)
    await search.submit(`关键词 ${index}`)
  expect(search.history.value).toHaveLength(12)
  expect(search.history.value[0]).toBe('关键词 12')
  expect(search.history.value[11]).toBe('关键词 1')
})
