import { Buffer } from 'node:buffer'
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
    await dialog.getByRole('button', { name: '播放器', exact: true }).click()
    await dialog.getByRole('button', { name: '快捷键', exact: true }).click()

    const stack = dialog.locator('.ui-navigation-stack__content')
    const panel = dialog.locator('[data-ui-dialog-panel]')
    const surface = dialog.locator('.ui-navigation-stack__page')
    const layout = surface.locator(':scope > div')
    const menu = layout.locator(':scope > nav')
    const content = dialog.locator('[data-player-shortcuts-content]')
    const stackBounds = await stack.boundingBox()
    const panelBounds = await panel.boundingBox()
    const layoutBounds = await layout.boundingBox()
    const menuBounds = await menu.boundingBox()
    const contentBounds = await content.boundingBox()
    const groupBounds = await content.locator('section').first().boundingBox()

    if (!stackBounds || !panelBounds || !layoutBounds || !menuBounds || !contentBounds || !groupBounds)
      throw new Error('偏好设置分栏缺少可测量边界')
    expect(Math.abs(stackBounds.x + stackBounds.width - layoutBounds.x - layoutBounds.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(stackBounds.y + stackBounds.height - layoutBounds.y - layoutBounds.height)).toBeLessThanOrEqual(1)
    expect(Math.abs(stackBounds.y + stackBounds.height - menuBounds.y - menuBounds.height)).toBeLessThanOrEqual(1)
    expect(Math.abs(panelBounds.x + panelBounds.width - layoutBounds.x - layoutBounds.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(panelBounds.y + panelBounds.height - layoutBounds.y - layoutBounds.height)).toBeLessThanOrEqual(1)
    await expect(surface).toHaveCSS('padding-right', '0px')
    await expect(surface).toHaveCSS('padding-bottom', '0px')
    expect(contentBounds.x - menuBounds.x - menuBounds.width).toBe(0)
    expect(layoutBounds.x + layoutBounds.width - contentBounds.x - contentBounds.width).toBe(8)
    expect(groupBounds.x - menuBounds.x - menuBounds.width).toBe(28)
    expect(layoutBounds.x + layoutBounds.width - groupBounds.x - groupBounds.width).toBe(28)
    await expect(content).toHaveCSS('scrollbar-gutter', 'stable')

    await content.hover()
    await page.mouse.wheel(0, 2000)

    await expect.poll(() => stack.evaluate(element => element.scrollTop)).toBe(0)
    await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect(dialog.getByRole('button', { name: '账号' })).toBeVisible()
    await expect(menu).toHaveCSS('overflow-y', 'auto')
    await expect(content).toHaveCSS('overflow-y', 'auto')
    expect(errors).toEqual([])
  })

  test('桌面端顶层设置内容保持完整边距', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    const layout = dialog.locator('.ui-navigation-stack__page > div')
    const menu = layout.locator(':scope > nav')
    const content = layout.locator(':scope > div')

    async function margins(label: string) {
      await dialog.getByRole('button', { name: label, exact: true }).click()
      const item = content.locator(':scope > *').first()
      await expect(item).toBeVisible()
      const layoutBounds = await layout.boundingBox()
      const menuBounds = await menu.boundingBox()
      const itemBounds = await item.boundingBox()

      if (!layoutBounds || !menuBounds || !itemBounds)
        throw new Error(`${label}设置内容缺少可测量边界`)
      expect(itemBounds.x - menuBounds.x - menuBounds.width).toBe(28)
      expect(layoutBounds.x + layoutBounds.width - itemBounds.x - itemBounds.width).toBe(28)
    }

    await margins('账号')
    const layoutBounds = await layout.boundingBox()
    const logoutBounds = await dialog.getByRole('button', { name: '退出登录' }).boundingBox()

    if (!layoutBounds || !logoutBounds)
      throw new Error('账号退出操作缺少可测量边界')
    expect(layoutBounds.y + layoutBounds.height - logoutBounds.y - logoutBounds.height).toBe(28)
    await margins('外观')
    await margins('关于')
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
    const player = dialog.getByRole('button', { name: '播放器', exact: true })
    await player.click()

    await expect(player).toHaveAttribute('aria-expanded', 'true')
    await expect(dialog.getByRole('tab')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '播放', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(dialog.getByRole('button', { name: '快捷键', exact: true })).toBeVisible()
    const layoutBounds = await dialog.locator('.ui-navigation-stack__page > div').boundingBox()
    const menuBounds = await dialog.locator('.ui-navigation-stack__page > div > nav').boundingBox()
    const control = dialog.getByRole('heading', { name: '控制' }).locator('..')
    const content = control.locator('..')
    const contentBounds = await content.boundingBox()
    const controlBounds = await control.boundingBox()

    if (!layoutBounds || !menuBounds || !contentBounds || !controlBounds)
      throw new Error('播放器设置内容缺少可测量边界')
    expect(contentBounds.x - menuBounds.x - menuBounds.width).toBe(0)
    expect(layoutBounds.x + layoutBounds.width - contentBounds.x - contentBounds.width).toBe(8)
    expect(controlBounds.x - menuBounds.x - menuBounds.width).toBe(28)
    expect(layoutBounds.x + layoutBounds.width - controlBounds.x - controlBounds.width).toBe(28)
    await expect(content).toHaveCSS('scrollbar-gutter', 'stable')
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
    await setupHarness(page, {
      gmValues: { USER_SETTINGS: { theme: 'dark' } },
    })
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await dialog.getByRole('button', { name: '播放器', exact: true }).click()
    await dialog.getByRole('button', { name: '快捷键', exact: true }).click()

    await expect(dialog.getByText('播放 / 进度', { exact: true })).toBeVisible()
    await expect(dialog.getByText('收藏', { exact: true })).toBeVisible()
    await expect(dialog.getByText('IINA 播放', { exact: true })).toBeVisible()
    const shortcuts = dialog.locator('[data-player-shortcuts-preferences]')
    const content = shortcuts.locator('[data-player-shortcuts-content]')
    const dock = shortcuts.locator('[data-ui-floating-dock]')
    const actions = shortcuts.locator('[data-player-shortcuts-actions]')
    const menu = dialog.locator('.ui-navigation-stack__page > div > nav')

    await expect(dock).toHaveClass(/ui-glass-floating/)
    await expect(shortcuts.locator('.ui-glass-floating')).toHaveCount(1)
    await expect(actions).toHaveCSS('background-image', /linear-gradient/)
    const gradient = await actions.evaluate((element) => {
      const probe = document.createElement('div')
      probe.style.backgroundImage = 'linear-gradient(to top, oklch(0.278 0.0055 286.04 / 0.96) 0%, oklch(0.278 0.0055 286.04 / 0.84) 55%, transparent 100%)'
      document.body.append(probe)
      const expected = getComputedStyle(probe).backgroundImage
      probe.remove()
      return {
        actual: getComputedStyle(element).backgroundImage,
        expected,
      }
    })
    expect(gradient.actual).toBe(gradient.expected)
    const rootBounds = await shortcuts.boundingBox()
    const contentBounds = await content.boundingBox()
    const actionBounds = await actions.boundingBox()
    const dockBounds = await dock.boundingBox()
    const menuBounds = await menu.boundingBox()

    if (!rootBounds || !contentBounds || !actionBounds || !dockBounds || !menuBounds)
      throw new Error('快捷键内容与底部操作区缺少可测量边界')
    expect(contentBounds.y + contentBounds.height - actionBounds.y).toBeGreaterThan(32)
    expect(Math.abs(actionBounds.x - rootBounds.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(actionBounds.width - rootBounds.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(actionBounds.x - menuBounds.x - menuBounds.width)).toBeLessThanOrEqual(1)
    expect(rootBounds.x + rootBounds.width - dockBounds.x - dockBounds.width).toBeGreaterThanOrEqual(8)
    expect(rootBounds.x + rootBounds.width - dockBounds.x - dockBounds.width).toBeLessThanOrEqual(16)

    await content.evaluate(element => element.scrollTop = element.scrollHeight)
    const lastBounds = await content.locator('section').last().boundingBox()

    if (!lastBounds)
      throw new Error('快捷键最后一组缺少可测量边界')
    expect(lastBounds.y + lastBounds.height).toBeLessThanOrEqual(dockBounds.y - 8)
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

  test('快捷键导入成功时使用应用 Dialog 反馈', async ({ page }) => {
    const errors = watch(page)
    const alerts: string[] = []
    page.on('dialog', (dialog) => {
      alerts.push(dialog.message())
      void dialog.dismiss()
    })
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const preferences = page.getByRole('dialog', { name: '偏好设置' })
    await preferences.getByRole('button', { name: '播放器', exact: true }).click()
    await preferences.getByRole('button', { name: '快捷键', exact: true }).click()
    await preferences.locator('input[type="file"]').setInputFiles({
      name: 'shortcuts.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        actionKeyBindings: { togglePlay: ['Enter'] },
      })),
    })

    const dialog = page.getByRole('dialog', { name: '快捷键导入成功' })
    await expect(dialog).toContainText('已导入快捷键配置。')
    await dialog.getByRole('button', { name: '确认' }).click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('x-player-preferences') ?? '{}')
        .shortcutsPreference
        .actionKeyBindings
        .togglePlay,
    )).toEqual(['Enter'])
    expect(alerts).toEqual([])
    expect(errors).toEqual([])
  })

  test('快捷键导入失败时使用应用 Dialog 反馈', async ({ page }) => {
    const errors = watch(page)
    const alerts: string[] = []
    page.on('dialog', (dialog) => {
      alerts.push(dialog.message())
      void dialog.dismiss()
    })
    await setupHarness(page)
    await page.goto(MASTER_URL)

    await page.locator('button[title="偏好设置"]:visible').click()
    const preferences = page.getByRole('dialog', { name: '偏好设置' })
    await preferences.getByRole('button', { name: '播放器', exact: true }).click()
    await preferences.getByRole('button', { name: '快捷键', exact: true }).click()
    await preferences.locator('input[type="file"]').setInputFiles({
      name: 'shortcuts.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{invalid'),
    })

    const dialog = page.getByRole('dialog', { name: '快捷键导入失败' })
    await expect(dialog).toContainText('配置文件不是有效的 JSON。')
    await dialog.getByRole('button', { name: '确认' }).click()
    await expect(dialog).toBeHidden()
    expect(alerts).toEqual([])
    expect(errors).toEqual([])
  })

  test('播放器快捷键入口直达通用偏好的快捷键页面', async ({ page }) => {
    const errors = watch(page)
    await setupVideo(page)
    await page.goto(videoUrl(EPISODES[0].pc))

    await page.keyboard.press('Shift+k')

    const dialog = page.getByRole('dialog', { name: '偏好设置' })
    await expect(dialog).toHaveCount(1)
    await expect(dialog.getByRole('button', { name: '快捷键', exact: true })).toHaveAttribute('aria-current', 'page')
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
