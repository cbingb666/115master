import { expect, test } from '@playwright/test'
import { MASTER_URL, setupHarness, watch } from '../support'
import { EPISODES, setupVideo, videoUrl } from './video/support'

test.describe('偏好设置', () => {
  test('桌面端窗口固定为 42rem 高', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const panel = page.getByRole('dialog', { name: '偏好设置' }).locator('[data-ui-dialog-panel]')

    await expect.poll(() => panel.evaluate(element => element.getBoundingClientRect().height)).toBe(672)
    expect(errors).toEqual([])
  })

  test('桌面端分类导航与设置内容独立滚动', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await dialog.getByRole('button', { name: '播放器' }).click()
    await dialog.getByRole('tab', { name: '快捷键' }).click()

    const stack = dialog.locator('.ui-navigation-stack__content')
    const layout = dialog.locator('.ui-navigation-stack__page > div')
    const menu = layout.locator(':scope > nav')
    const content = layout.locator(':scope > div')

    await content.hover()
    await page.mouse.wheel(0, 2000)

    await expect.poll(() => stack.evaluate(element => element.scrollTop)).toBe(0)
    await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect(dialog.getByRole('button', { name: '账号' })).toBeVisible()
    await expect(menu).toHaveCSS('overflow-y', 'auto')
    await expect(content).toHaveCSS('overflow-y', 'auto')
    expect(errors).toEqual([])
  })

  test('移动端窗口固定为视口高度的 80%', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.locator('button[title="偏好设置"]:visible').click()
    const panel = page.getByRole('dialog', { name: '偏好设置' }).locator('[data-ui-dialog-panel]')

    await expect.poll(() => panel.evaluate(element =>
      Math.round(element.getBoundingClientRect().height / window.innerHeight * 100),
    )).toBe(80)
    expect(errors).toEqual([])
  })

  test('通用偏好可修改播放器的自动播放设置', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await dialog.getByRole('button', { name: '播放器' }).click()

    const toggle = dialog.getByRole('checkbox', { name: '自动播放' })
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('x-player-preferences') ?? '{}').autoPlay,
    )).toBe(false)
    expect(errors).toEqual([])
  })

  test('播放器右键入口直达通用偏好的播放器页面', async ({ page }) => {
    const errors = watch(page)
    await setupVideo(page)
    await page.goto(videoUrl(EPISODES[0].pc))

    await page.mouse.click(720, 450, { button: 'right' })
    await page.getByRole('menu', { name: '播放器操作' }).getByText('偏好设置', { exact: true }).click()

    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await expect(dialog).toHaveCount(1)
    await expect(dialog.getByRole('button', { name: '账号' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '播放器' })).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: '自动播放' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('播放器页面保留完整的播放偏好', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await dialog.getByRole('button', { name: '播放器' }).click()

    await expect(dialog.getByRole('tab', { name: '播放' })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByRole('tab', { name: '快捷键' })).toBeVisible()
    await expect(dialog.getByRole('spinbutton', { name: '长按倍速' })).toHaveValue('3')
    await expect(dialog.getByRole('spinbutton', { name: '快进 / 后退', exact: true })).toHaveValue('5')
    await expect(dialog.getByRole('spinbutton', { name: '高速快进 / 后退', exact: true })).toHaveValue('30')
    await expect(dialog.getByRole('spinbutton', { name: '百分比快进 / 后退', exact: true })).toHaveValue('10')
    await expect(dialog.getByRole('checkbox', { name: '自动缓冲预览图' })).toBeChecked()
    await dialog.getByRole('combobox', { name: '最大采样间隔' }).selectOption('120')
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('x-player-preferences') ?? '{}').thumbnailsSamplingInterval,
    )).toBe(120)
    expect(errors).toEqual([])
  })

  test('通用偏好可编辑播放器快捷键', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await dialog.getByRole('button', { name: '播放器' }).click()
    await dialog.getByRole('tab', { name: '快捷键' }).click()

    await expect(dialog.getByText('播放 / 进度', { exact: true })).toBeVisible()
    await expect(dialog.getByText('收藏', { exact: true })).toBeVisible()
    await expect(dialog.getByText('IINA 播放', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '播放/暂停：添加快捷键' }).click()
    await page.keyboard.press('x')
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('x-player-preferences') ?? '{}')
        .shortcutsPreference
        .actionKeyBindings
        .togglePlay,
    )).toEqual(['Space', 'x'])
    expect(errors).toEqual([])
  })

  test('播放器快捷键入口直达通用偏好的快捷键页面', async ({ page }) => {
    const errors = watch(page)
    await setupVideo(page)
    await page.goto(videoUrl(EPISODES[0].pc))

    await page.keyboard.press('Shift+k')

    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await expect(dialog).toHaveCount(1)
    await expect(dialog.getByRole('tab', { name: '快捷键' })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByText('播放 / 进度', { exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('移动端按多层 section 逐级导航播放器偏好', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await setupVideo(page)
    await page.goto(videoUrl(EPISODES[0].pc))

    await page.keyboard.press('Shift+k')
    const dialog = page.locator('dialog.ui-dialog').filter({
      has: page.locator('[data-ui-navigation-stack]'),
    })
    await expect(page.getByRole('dialog', { name: '快捷键' })).toBeVisible()
    await expect(dialog.getByRole('tab')).toHaveCount(0)
    await expect(dialog.getByText('播放 / 进度', { exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: '返回播放器' }).click()
    await expect(page.getByRole('dialog', { name: '播放器' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '播放', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '快捷键', exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: '返回偏好设置' }).click()
    await expect(page.getByRole('dialog', { name: '偏好设置' })).toBeVisible()
    await dialog.getByRole('button', { name: '播放器', exact: true }).click()

    await expect(page.getByRole('dialog', { name: '播放器' })).toBeVisible()
    await dialog.getByRole('button', { name: '播放', exact: true }).click()
    await expect(page.getByRole('dialog', { name: '播放' })).toBeVisible()
    await expect(dialog.getByRole('tab')).toHaveCount(0)
    await expect(dialog.getByRole('checkbox', { name: '自动播放' })).toBeVisible()
    await expect(dialog.locator('.ui-navigation-stack__content')).toHaveCSS('overflow-y', 'auto')
    await expect(dialog.locator('.ui-navigation-stack__content [class~="overflow-y-auto"]')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})
