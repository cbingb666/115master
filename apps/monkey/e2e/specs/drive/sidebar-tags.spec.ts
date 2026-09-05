import { expect, test } from '@playwright/test'
import { json } from '../../support'
import { boot, watch } from './helpers'

const LABEL_RE = /^https:\/\/webapi\.115\.com\/label\/list/
const SEARCH_RE = /^https:\/\/webapi\.115\.com\/files\/search/

test('侧边栏显示标签列表、移除原标签入口并可按单标签筛选', async ({ page }) => {
  const errors = watch(page)
  const searches: URL[] = []
  await boot(page, {
    mocks: api => api
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 2,
          list: [
            { id: '1', name: '电影', color: '#FF4B30' },
            { id: '2', name: '4K', color: '#2670FC' },
          ],
        },
      }))
      .override(SEARCH_RE, ({ route, url }) => {
        searches.push(url)
        return json(route, {
          state: true,
          count: 0,
          is_asc: 1,
          order: 'file_name',
          offset: 0,
          cur: 1,
          data: [],
        })
      }),
  })

  const sidebar = page.locator('.ui-glass-panel')
  const tags = sidebar.getByRole('navigation', { name: '标签' })
  await expect(sidebar.getByRole('link', { name: '标签', exact: true })).toHaveCount(0)
  await expect(tags.getByRole('link')).toHaveText(['电影', '4K'])

  await tags.getByRole('link', { name: '电影', exact: true }).click()

  await expect(page).toHaveURL(/#\/drive\?tags=1$/)
  await expect.poll(() => searches.length).toBe(1)
  expect(searches[0]!.searchParams.get('file_label')).toBe('1')
  await expect(tags.locator('[aria-current="page"]')).toHaveText('电影')
  expect(errors).toEqual([])
})
