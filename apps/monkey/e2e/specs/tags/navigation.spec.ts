import { expect, test } from '@playwright/test'
import { json, MASTER_URL, setupHarness, video, watch } from '../../support'

const LABEL_RE = /^https:\/\/webapi\.115\.com\/label\/list/
const SEARCH_RE = /^https:\/\/webapi\.115\.com\/files\/search/

test('标签页使用“标签”作为页面标题', async ({ page }) => {
  await setupHarness(page)
  await page.goto(`${MASTER_URL}#/tags`)

  await expect(page).toHaveTitle('标签 · 115Master')
})

test('标签页头部图标与筛选页保持同一尺寸', async ({ page }) => {
  await setupHarness(page)
  await page.goto(`${MASTER_URL}#/tags`)

  const icon = page.locator('[data-ui-header-content] .ui-pill svg')
  await expect(icon).toHaveCSS('width', '16px')
  await expect(icon).toHaveCSS('height', '16px')
})

test('点击标签后在网盘按该标签筛选文件', async ({ page }) => {
  const errors = watch(page)
  const requests: URL[] = []
  await setupHarness(page, {
    mocks: api => api
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 1,
          list: [{ id: '1', name: '电影', color: '#FF4B30' }],
        },
      }))
      .override(SEARCH_RE, ({ route, url }) => {
        requests.push(url)
        return json(route, {
          state: true,
          count: 1,
          is_asc: 1,
          order: 'file_name',
          offset: 0,
          cur: 1,
          data: [{
            ...video('标签电影.mp4', '0'),
            ns: '',
          }],
        })
      }),
  })
  await page.goto(`${MASTER_URL}#/tags`)

  await page.locator('[data-ui-collection-selection-key]:has(span[title="电影"])').click()

  await expect(page).toHaveURL(/#\/drive\?tags=1$/)
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]!.searchParams.get('file_label')).toBe('1')
  await expect(page.locator('[data-ui-collection-selection-key]').getByText('标签电影.mp4', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('多选标签后查看同时包含所选标签的文件', async ({ page }) => {
  const errors = watch(page)
  const requests: URL[] = []
  await setupHarness(page, {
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
        requests.push(url)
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
  await page.goto(`${MASTER_URL}#/tags`)

  const row = (name: string) => page.locator(`[data-ui-collection-selection-key]:has(span[title="${name}"])`)
  await row('电影').click({ modifiers: ['Meta'] })
  await row('4K').click({ modifiers: ['Meta'] })
  await page.getByRole('button', { name: '筛选文件' }).click()

  await expect(page).toHaveURL(/#\/drive\?tags=1,2$/)
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]!.searchParams.get('file_label')).toBe('1,2')
  await expect(page.getByRole('button', { name: '查看路径，当前：标签： 电影、4K', exact: true }))
    .toContainText('标签： 电影、4K')
  expect(errors).toEqual([])
})

test('标签筛选页路径入口显示当前标签名称', async ({ page }) => {
  await setupHarness(page, {
    mocks: api => api
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 1,
          list: [{ id: '1', name: '电影', color: '#FF4B30' }],
        },
      }))
      .override(SEARCH_RE, ({ route }) => json(route, {
        state: true,
        count: 0,
        is_asc: 1,
        order: 'file_name',
        offset: 0,
        cur: 1,
        data: [],
      })),
  })
  await page.goto(`${MASTER_URL}#/drive?tags=1`)

  const current = page.getByRole('button', { name: '查看路径，当前：标签： 电影', exact: true })
  await expect(current).toContainText('标签： 电影')
  await expect(current).toHaveAttribute('aria-haspopup', 'dialog')
})

test('标签筛选为空时显示统一空状态', async ({ page }) => {
  await setupHarness(page, {
    mocks: api => api
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 1,
          list: [{ id: '1', name: '电影', color: '#FF4B30' }],
        },
      }))
      .override(SEARCH_RE, ({ route }) => json(route, {
        state: true,
        count: 0,
        is_asc: 1,
        order: 'file_name',
        offset: 0,
        cur: 1,
        data: [],
      })),
  })
  await page.goto(`${MASTER_URL}#/drive?tags=1`)

  await expect(page.getByText('暂无文件')).toBeVisible()
})
