import { expect, test } from '@playwright/test'
import { boot, row } from './helpers'

test('手机卡片视图没有横向溢出，滚动选择后仍可操作', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await boot(page)
  await page.getByRole('button', { name: '切换布局，当前列表' }).click()
  await row(page, '条目25.pdf').scrollIntoViewIfNeeded()
  await row(page, '条目25.pdf').click()
  await expect(page.getByRole('button', { name: '还原', exact: true })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: info.outputPath('mobile-card.png'), fullPage: false })
  await page.getByRole('button', { name: '彻底删除', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '彻底删除所选 1 项' })).toBeVisible()
})
