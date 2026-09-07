import { expect, test } from '@playwright/test'
import { HOME_URL } from '../../support'
import { boot, watch } from './helpers'

test('桌面侧栏可在当前标签页返回 115 官方网盘根目录', async ({ page }) => {
  const errors = watch(page)
  await boot(page)

  const link = page.getByRole('link', { name: '返回 115 官方页面', exact: true })
  await expect(link).toBeVisible()
  await link.click()

  await expect(page).toHaveURL(url => `${url.origin}${url.pathname}${url.search}` === HOME_URL)
  expect(errors).toEqual([])
})

test('移动菜单可在当前标签页返回 115 官方网盘根目录', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await boot(page)
  await page.getByRole('button', { name: '打开菜单' }).click()

  const link = page.getByRole('dialog', { name: '导航菜单' })
    .getByRole('link', { name: '返回 115 官方页面', exact: true })
  await expect(link).toBeVisible()
  await link.click()

  await expect(page).toHaveURL(url => `${url.origin}${url.pathname}${url.search}` === HOME_URL)
  expect(errors).toEqual([])
})
