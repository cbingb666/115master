import { expect, test } from '@playwright/test'
import { json } from '../../support'
import { boot, entries, row, SECURITY } from './helpers'

test('密钥错误保留弹窗，按项彻底删除只处理所选条目，清空独立确认整个回收站', async ({ page }) => {
  const { api, items } = await boot(page, entries(3))
  const requests: Record<string, string>[] = []
  api.override(SECURITY, ({ route }) => json(route, { state: true, data: { is_new: true, is_set: true } }))
  api.override(/^https:\/\/webapi\.115\.com\/rb\/clean/, ({ route }) => {
    const data = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''))
    requests.push(data)
    if (data.password !== '123456')
      return json(route, { state: false, errno: '40101032', error: '安全密钥错误' })
    const ids = Object.entries(data).filter(([key]) => key.startsWith('rid[')).map(([, id]) => id)
    items.splice(0, items.length, ...(ids.length ? items.filter(item => !ids.includes(item.id)) : []))
    return json(route, { state: true })
  })

  await row(page, '条目01.pdf').click()
  await page.getByRole('button', { name: '彻底删除', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '彻底删除所选 1 项', exact: true })
  await expect(dialog.getByRole('button', { name: '确认删除', exact: true })).toBeDisabled()
  await dialog.getByLabel('安全密钥', { exact: true }).fill('000000')
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('安全密钥错误')
  await dialog.getByLabel('安全密钥', { exact: true }).fill('123456')
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, '条目01.pdf')).toHaveCount(0)
  await expect(row(page, '条目02.pdf')).toBeVisible()
  expect(requests).toEqual([
    { 'rid[0]': '1000', 'password': '000000' },
    { 'rid[0]': '1000', 'password': '123456' },
  ])

  await row(page, '条目02.pdf').click()
  await page.getByRole('button', { name: '清空回收站', exact: true }).click()
  const clear = page.getByRole('dialog', { name: '清空整个回收站', exact: true })
  await expect(clear.getByLabel('安全密钥', { exact: true })).toHaveValue('')
  await clear.getByLabel('安全密钥', { exact: true }).fill('123456')
  await clear.getByRole('button', { name: '确认清空', exact: true }).click()
  await expect(page.getByText('回收站为空', { exact: true })).toBeVisible()
  expect(requests[2]).toEqual({ password: '123456' })
})

;[
  { state: { is_set: false, is_new: false }, page: 'superpwd', message: '请先设置安全密钥。' },
  { state: { is_set: true, is_new: false }, page: 'forgot_superpwd', message: '请先重置安全密钥，再进行操作。' },
].forEach(({ state, page: destination, message }) => {
  test(`安全密钥引导：${message}`, async ({ page }) => {
    const { api } = await boot(page, entries(1))
    api.override(SECURITY, ({ route }) => json(route, { state: true, data: state }))
    await page.getByRole('button', { name: '清空回收站', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '清空整个回收站' })
    await expect(dialog.getByText(message, { exact: true })).toBeVisible()
    const link = dialog.getByRole('link', { name: '前往 115 设置安全密钥' })
    await expect(link).toHaveAttribute('href', `https://115.com/?nav=safe&mode=my_set&open=${destination}`)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(dialog.getByRole('button', { name: '确认清空' })).toBeDisabled()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(row(page, '条目01.pdf')).toBeVisible()
  })
})
