import { expect, test } from '@playwright/test'
import { json, MASTER_URL, setupHarness, watch } from '../../support'
import { boot, entries, LIST, row } from './helpers'

test('从侧边栏进入回收站，查看文件与文件夹的名称、大小、原目录和删除时间', async ({ page }) => {
  const errors = watch(page)
  await setupHarness(page, {
    mocks: api => api.override(/^https:\/\/webapi\.115\.com\/rb(?:\?|$)/, ({ route }) => json(route, {
      state: true,
      count: '2',
      offset: 0,
      page_size: 30,
      order: 'dtime',
      is_asc: 0,
      rb_pass: 1,
      data: [
        { id: '101', type: '1', file_name: '旅行计划.pdf', file_size: '1024', dtime: '1788739200', status: '0', cid: 0, parent_name: '资料' },
        { id: '102', type: '2', file_name: '旧照片', file_size: '2048', dtime: '1788652800', status: '0', cid: 0, parent_name: '根目录' },
      ],
    })),
  })
  await page.goto(MASTER_URL)
  await page.getByRole('link', { name: '回收站', exact: true }).click()
  const list = page.getByRole('list', { name: '回收站列表' })
  await expect(list.getByText('旅行计划.pdf', { exact: true })).toBeVisible()
  await expect(list.getByText('旧照片', { exact: true })).toBeVisible()
  await expect(list.getByText('资料', { exact: true })).toBeVisible()
  await expect(list.getByText('1.00 KB', { exact: true })).toBeVisible()
  await expect(list.getByText(/2026-09-07/)).toBeVisible()
  expect(errors).toEqual([])
})

test('无限滚动加载更多失败时保留当前条目，重试后继续加载', async ({ page }) => {
  const { api, items } = await boot(page)
  let fail = true
  api.override(LIST, ({ route, url }) => {
    const offset = Number(url.searchParams.get('offset'))
    if (offset > 0 && fail)
      return json(route, { state: false, error: '暂时无法加载' })
    return json(route, { state: true, count: '65', data: items.slice(offset, offset + 30), rb_pass: 1 })
  })
  await page.getByLabel('加载方式', { exact: true }).selectOption('infinite')
  await expect(row(page, '条目01.pdf')).toBeVisible()
  await row(page, '条目01.pdf').click()
  await page.getByRole('button', { name: '加载更多', exact: true }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: '重试加载', exact: true })).toBeVisible()
  await expect(row(page, '条目01.pdf').getByRole('checkbox')).toBeChecked()
  fail = false
  await page.getByRole('button', { name: '重试加载', exact: true }).click()
  await expect(row(page, '条目31.pdf')).toBeVisible()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
})

test('无限滚动还原后重新读取已加载范围，保持浏览位置', async ({ page }) => {
  const { api, items, requests } = await boot(page)
  api.override(/^https:\/\/webapi\.115\.com\/rb\/revert/, ({ route }) => {
    items.splice(30, 1)
    return json(route, { state: true })
  })
  await page.getByLabel('加载方式', { exact: true }).selectOption('infinite')
  await page.getByRole('button', { name: '加载更多', exact: true }).scrollIntoViewIfNeeded()
  await row(page, '条目31.pdf').click({ button: 'right' })
  const position = await page.evaluate(() => window.scrollY)
  const before = requests.length
  await page.getByRole('menuitem', { name: '还原', exact: true }).click()
  await expect(row(page, '条目31.pdf')).toHaveCount(0)
  await expect(row(page, '条目61.pdf')).toHaveCount(1)
  expect(requests.slice(before).map(url => url.searchParams.get('offset')).sort()).toEqual(['0', '30'])
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(position - 100)
})

test('列表加载失败显示错误，重试后恢复内容', async ({ page }) => {
  const { api } = await boot(page, entries(1))
  api.override(LIST, ({ route }) => json(route, { state: false, error: '回收站加载失败' }))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByText(/回收站加载失败/)).toBeVisible()
  await expect(page.getByText('回收站为空', { exact: true })).toHaveCount(0)
  api.override(LIST, ({ route }) => json(route, { state: true, count: '1', data: entries(1), rb_pass: 1 }))
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(row(page, '条目01.pdf')).toBeVisible()
})

test('分页全选仅覆盖当前页，切换卡片保留选择，翻页清空选择，浏览偏好独立记忆', async ({ page }) => {
  await boot(page)
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await expect(page.getByText('已选 30 项', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '切换布局，当前列表' }).click()
  await expect(page.getByRole('list', { name: '回收站列表' })).toHaveAttribute('data-app-view-type', 'card')
  await expect(page.getByText('已选 30 项', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(row(page, '条目31.pdf')).toBeVisible()
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
  await page.getByLabel('每页数量', { exact: true }).selectOption('50')
  await expect(row(page, '条目01.pdf')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('list', { name: '回收站列表' })).toHaveAttribute('data-app-view-type', 'card')
  await expect(page.getByLabel('每页数量', { exact: true })).toHaveValue('50')
  await expect(page.getByLabel('加载方式', { exact: true })).toHaveValue('pagination')
})

test('无限滚动新增条目不扩大已有选择，切换删除时间排序重新定位并清空选择', async ({ page }) => {
  const { requests } = await boot(page)
  await page.getByLabel('加载方式', { exact: true }).selectOption('infinite')
  await expect(row(page, '条目01.pdf')).toBeVisible()
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await expect(page.getByText('已选 30 项', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '加载更多', exact: true }).scrollIntoViewIfNeeded()
  await expect(row(page, '条目31.pdf')).toBeVisible()
  await expect(row(page, '条目31.pdf').getByRole('checkbox')).not.toBeChecked()
  await expect(page.getByText('已选 30 项', { exact: true })).toBeVisible()
  await page.getByLabel('删除时间排序', { exact: true }).selectOption('1')
  await expect(row(page, '条目65.pdf')).toBeVisible()
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('加载方式', { exact: true })).toHaveValue('infinite')
  expect(requests.every(url => url.searchParams.get('o') === 'dtime')).toBe(true)
})
