import { expect, test } from '@playwright/test'
import { json } from '../../support'
import { boot, entries, LIST, row, SECURITY } from './helpers'

for (const operation of ['restore', 'delete'] as const) {
  test(`批量${operation === 'restore' ? '还原' : '删除'}整体失败后核对已处理项，重试仅提交剩余范围`, async ({ page }) => {
    const { api, items } = await boot(page, entries(3))
    const requests: string[][] = []
    const label = operation === 'restore' ? '还原' : '彻底删除'
    const confirm = operation === 'restore' ? '确认还原' : '确认删除'
    api.override(SECURITY, ({ route }) => json(route, { state: true, data: { is_new: true, is_set: true } }))
    api.override(operation === 'restore' ? /^https:\/\/webapi\.115\.com\/rb\/revert/ : /^https:\/\/webapi\.115\.com\/rb\/clean/, ({ route }) => {
      const params = new URLSearchParams(route.request().postData() ?? '')
      requests.push([...params].filter(([key]) => key.startsWith('rid[')).map(([, id]) => id))
      items.splice(0, 1)
      if (requests.length === 1)
        items[0]!.status = '-1'
      return json(route, { state: false, error: '部分条目处理失败' })
    })
    await page.getByRole('button', { name: '全选', exact: true }).click()
    await page.getByRole('button', { name: label, exact: true }).click()
    const dialog = page.getByRole('dialog')
    if (operation === 'delete')
      await dialog.getByLabel('安全密钥', { exact: true }).fill('123456')
    await dialog.getByRole('button', { name: confirm, exact: true }).click()
    await expect(dialog).toHaveAccessibleName(`${label}所选 1 项`)
    await expect(dialog.getByRole('alert')).toContainText('部分条目处理失败')
    if (operation === 'delete')
      await dialog.getByLabel('安全密钥', { exact: true }).fill('654321')
    // 第二次服务端同样返回整体失败，但剩余所选项已处理，不能保留空范围的提交按钮。
    items.splice(0, 1)
    await dialog.getByRole('button', { name: confirm, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
    expect(requests).toEqual([['1000', '1001', '1002'], ['1002']])
  })
}

test('业务失败后的列表核对期间不能再次提交，核对失败后须先刷新', async ({ page }) => {
  const { api, items } = await boot(page, entries(2))
  let release: (() => Promise<boolean>) | undefined
  let count = 0
  api.override(/^https:\/\/webapi\.115\.com\/rb\/revert/, ({ route }) => {
    count++
    return json(route, { state: false, error: '部分条目处理失败' })
  })
  api.override(LIST, ({ route }) => {
    release = () => route.abort('failed').then(() => true)
    return true
  })
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await page.getByRole('button', { name: '还原', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect.poll(() => !!release).toBe(true)
  await expect(dialog.getByRole('button', { name: '处理中', exact: true })).toBeDisabled()
  await release!()
  await expect(dialog.getByRole('alert')).toContainText('操作结果尚未确认')
  await expect(dialog.getByRole('button', { name: '确认还原', exact: true })).toBeDisabled()
  expect(count).toBe(1)
  api.override(LIST, ({ route }) => json(route, { state: true, count: '2', data: items, rb_pass: 1 }))
  await dialog.getByRole('button', { name: '刷新重试', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '确认还原', exact: true })).toBeEnabled()
})

test('提交中禁止关闭和重复提交，超时后核对列表并保留仍可操作的选择', async ({ page }) => {
  await page.clock.install()
  const { api, items } = await boot(page, entries(3))
  const requests: Record<string, string>[] = []
  api.override(SECURITY, ({ route }) => json(route, { state: true, data: { is_new: true, is_set: true } }))
  api.override(/^https:\/\/webapi\.115\.com\/rb\/clean/, ({ route }) => {
    requests.push(Object.fromEntries(new URLSearchParams(route.request().postData() ?? '')))
    items.splice(0, 1)
    // 模拟服务端已处理一个条目，但连接一直未返回响应。
    return true
  })
  await row(page, '条目01.pdf').click()
  await row(page, '条目02.pdf').click()
  await page.getByRole('button', { name: '彻底删除', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '彻底删除所选 2 项', exact: true })
  await dialog.getByLabel('安全密钥', { exact: true }).fill('123456')
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '处理中', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect.poll(() => requests.length).toBe(1)
  await page.clock.runFor(30_001)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('操作结果尚未确认')
  await expect(row(page, '条目01.pdf')).toHaveCount(0)
  await expect(row(page, '条目02.pdf').getByRole('checkbox')).toBeChecked()
  await expect(page.getByText('已选 1 项', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '彻底删除', exact: true })).toBeEnabled()
  expect(requests).toEqual([{ 'rid[0]': '1000', 'rid[1]': '1001', 'password': '123456' }])
})

test('结果核对失败时提供刷新重试，恢复后清除过期错误提示', async ({ page }) => {
  const { api, items } = await boot(page, entries(1))
  api.override(SECURITY, ({ route }) => json(route, { state: true, data: { is_new: true, is_set: true } }))
  api.override(/^https:\/\/webapi\.115\.com\/rb\/clean/, ({ route }) => route.abort('failed').then(() => true))
  api.override(LIST, ({ route }) => route.abort('failed').then(() => true))
  await row(page, '条目01.pdf').click()
  await page.getByRole('button', { name: '彻底删除', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '彻底删除所选 1 项' })
  await dialog.getByLabel('安全密钥', { exact: true }).fill('123456')
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.getByText('操作结果尚未确认，刷新失败，请重试刷新。', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '彻底删除', exact: true })).toBeDisabled()
  api.override(LIST, ({ route }) => json(route, { state: true, count: '1', data: items, rb_pass: 1 }))
  await page.getByRole('button', { name: '刷新重试', exact: true }).click()
  await expect(row(page, '条目01.pdf')).toBeVisible()
  await expect(page.getByText('操作结果尚未确认，刷新失败，请重试刷新。', { exact: true })).toHaveCount(0)
  await expect(page.getByText('已选 0 项', { exact: true })).toBeVisible()
})
