import { expect, test } from '@playwright/test'
import { json } from '../../support'
import { boot, entries, LIST, row } from './helpers'

test('单项还原从右键菜单直接执行，批量还原确认范围，成功后留在回收站刷新', async ({ page }) => {
  const { api, items } = await boot(page, entries(3))
  const requests: string[][] = []
  api.override(/^https:\/\/webapi\.115\.com\/rb\/revert/, ({ route }) => {
    const ids = [...new URLSearchParams(route.request().postData() ?? '').values()]
    requests.push(ids)
    items.splice(0, items.length, ...items.filter(item => !ids.includes(item.id)))
    return json(route, { state: true })
  })
  await row(page, '条目01.pdf').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '还原', exact: true }).click()
  await expect(row(page, '条目01.pdf')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(requests).toEqual([['1000']])

  await row(page, '条目02.pdf').click()
  await row(page, '条目03.pdf').click()
  await page.getByRole('button', { name: '还原', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '还原所选 2 项', exact: true })
  await expect(dialog).toBeVisible()
  expect(requests).toHaveLength(1)
  await dialog.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect(page.getByText('回收站为空', { exact: true })).toBeVisible()
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/#\/drive\/trash$/)
  expect(requests).toEqual([['1000'], ['1001', '1002']])
})

test('还原中条目不可选且禁止清空，自动跟进最多一分钟，之后可手动刷新', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-07T00:00:00Z') })
  const values = entries(2)
  Object.assign(values[0]!, { type: '2', status: '-1' })
  const { requests, items } = await boot(page, values)
  await expect(row(page, '条目01.pdf').getByRole('checkbox')).toBeDisabled()
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
  await page.clock.runFor(5000)
  await expect.poll(() => requests.length).toBeGreaterThan(1)
  await page.clock.runFor(60_000)
  await expect(page.getByText('仍有文件夹正在还原，可手动刷新', { exact: true })).toBeVisible()
  const count = requests.length
  await page.clock.runFor(30_000)
  expect(requests).toHaveLength(count)
  items[0]!.status = '0'
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(row(page, '条目01.pdf').getByRole('checkbox')).toBeEnabled()
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeEnabled()
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
})

test('页面不可见时暂停还原状态刷新，回到页面后继续跟进', async ({ page }) => {
  await page.clock.install()
  const values = entries(1)
  values[0]!.status = '-1'
  const { requests } = await boot(page, values)
  await expect(page.getByText('还原中', { exact: true })).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const count = requests.length
  await page.clock.runFor(15_000)
  expect(requests).toHaveLength(count)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(5000)
  await expect.poll(() => requests.length).toBeGreaterThan(count)
})

test('还原末页最后一项后回退到最近有效页', async ({ page }) => {
  const { api, items } = await boot(page, entries(31))
  api.override(/^https:\/\/webapi\.115\.com\/rb\/revert/, ({ route }) => {
    items.splice(30, 1)
    return json(route, { state: true })
  })
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await row(page, '条目31.pdf').click()
  await page.getByRole('button', { name: '还原', exact: true }).click()
  await expect(row(page, '条目01.pdf')).toBeVisible()
  await expect(page.getByRole('button', { name: '上一页', exact: true })).toBeDisabled()
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
})

test('已知还原任务移出原页后仍阻止清空，核对其消失后才解除保护', async ({ page }) => {
  const values = entries(65)
  Object.assign(values[29]!, { type: '2', status: '-1' })
  const { api, items } = await boot(page, values)
  await expect(row(page, '条目30.pdf').getByRole('checkbox')).toBeDisabled()
  items.unshift({ ...items[0]!, id: '9999', file_name: '新删除.pdf', dtime: '1788739300' })
  let observed = false
  api.override(LIST, ({ route, url }) => {
    const offset = Number(url.searchParams.get('offset'))
    const limit = Math.min(30, Number(url.searchParams.get('limit')))
    const data = items.slice(offset, offset + limit)
    return json(route, { state: true, count: String(items.length), page_size: limit, data, rb_pass: 1 }).then((result) => {
      observed ||= data.some(item => item.id === '1029' && item.status === '-1')
      return result
    })
  })
  await page.getByRole('button', { name: '3', exact: true }).click()
  await expect(row(page, '条目60.pdf')).toBeVisible()
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeDisabled()
  await expect.poll(() => observed).toBe(true)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeDisabled()
  items.splice(items.findIndex(item => item.id === '1029'), 1)
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeEnabled()
})

test('跨页核对发现可见条目正在还原时立即取消其选择并禁用操作', async ({ page }) => {
  const values = entries(65)
  values[0]!.status = '-1'
  const { api, items } = await boot(page, values)
  let release: (() => Promise<boolean>) | undefined
  api.override(LIST, ({ route, url }) => {
    const offset = Number(url.searchParams.get('offset'))
    const limit = Number(url.searchParams.get('limit'))
    if (limit === 1000) {
      release = () => {
        items[30]!.status = '-1'
        return json(route, { state: true, count: '65', data: items, rb_pass: 1 })
      }
      return true
    }
    return json(route, { state: true, count: '65', data: items.slice(offset, offset + limit), rb_pass: 1 })
  })
  await page.getByRole('button', { name: '2', exact: true }).click()
  await row(page, '条目31.pdf').click()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
  await expect.poll(() => !!release).toBe(true)
  await release!()
  await expect(row(page, '条目31.pdf').getByRole('checkbox')).toBeDisabled({ timeout: 1000 })
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
})

test('扫描期间条目前移且总数不变时仍保留已知还原任务的清空保护', async ({ page }) => {
  await page.clock.install()
  const values = entries(90)
  values[60]!.status = '-1'
  const { api, items } = await boot(page, values)
  await page.getByRole('button', { name: '3', exact: true }).click()
  await expect(row(page, '条目61.pdf').getByRole('checkbox')).toBeDisabled()
  let scanned = 0
  let shifted = false
  api.override(LIST, ({ route, url }) => {
    const offset = Number(url.searchParams.get('offset'))
    const limit = Math.min(30, Number(url.searchParams.get('limit')))
    const data = items.slice(offset, offset + limit)
    if (Number(url.searchParams.get('limit')) === 1000) {
      scanned++
      if (offset > 0 && !shifted) {
        shifted = true
        items.splice(50, 1)
        items.push({ ...items[items.length - 1]!, id: '9999', dtime: '1' })
      }
    }
    return json(route, { state: true, count: '90', page_size: limit, data, rb_pass: 1 })
  })
  await page.getByRole('button', { name: '1', exact: true }).click()
  await expect.poll(() => scanned).toBeGreaterThanOrEqual(3)
  await page.clock.runFor(10_000)
  await expect(page.getByRole('button', { name: '清空回收站', exact: true })).toBeDisabled()
})
