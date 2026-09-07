import { expect, test } from '@playwright/test'
import { dirs, FILES_RE, filesRes, json, SHORTCUTS_RE } from '../../support'
import { boot, record, row, watch } from './helpers'

const SEARCH_RE = /^https:\/\/webapi\.115\.com\/files\/search/
const ORDER_RE = /^https:\/\/webapi\.115\.com\/files\/order/
const OFFLINE_RE = /^https:\/\/115\.com\/web\/lixian\?/
const DOWNPATH_RE = /^https:\/\/webapi\.115\.com\/offine\/downpath/
const CLOUD_CID = '2001'

async function bootWithOffline(
  page: Parameters<typeof boot>[0],
  shortcuts = false,
  recent: readonly { file_id: string, file_name: string }[] = [],
  path?: { cid: string, name: string }[],
) {
  await boot(page, {
    mocks: (api) => {
      if (shortcuts) {
        api.override(SHORTCUTS_RE, ({ route }) => json(route, {
          state: true,
          data: {
            list: [{ file_id: '1002', file_name: '电影', sort: '1' }],
          },
        }))
      }
      api.override(OFFLINE_RE, ({ route }) => json(route, {
        state: true,
        count: 10,
        surplus: 8,
        used: 2,
        package: [],
        max_size: 0,
      }))
      api.override(DOWNPATH_RE, ({ route }) => json(route, {
        state: true,
        data: [
          { file_id: CLOUD_CID, file_name: '云下载' },
          ...recent,
        ],
      }))
      api.override(FILES_RE, ({ route, url }) => {
        if (url.searchParams.get('cid') !== CLOUD_CID)
          return
        return json(route, {
          ...filesRes(
            dirs[0],
            Number(url.searchParams.get('offset')) || 0,
            Number(url.searchParams.get('limit')) || 20,
          ),
          path: path ?? [
            { cid: '0', name: '根目录' },
            { cid: CLOUD_CID, name: '云下载' },
          ],
        })
      })
    },
  })
}

async function openPicker(page: Parameters<typeof boot>[0]) {
  await page.getByRole('button', { name: '离线下载' }).click()
  const offline = page.getByRole('dialog', { name: '离线下载' })
  await expect(offline).toBeVisible()
  await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()

  const picker = page.getByRole('dialog', { name: '保存到' })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('list', { name: '文件列表' })).toBeVisible()
  await expect(picker.getByRole('button', { name: '保存到此目录', exact: true })).toBeVisible()
  return picker
}

async function closePicker(page: Parameters<typeof boot>[0]) {
  const picker = page.getByRole('dialog', { name: '保存到' })
  if (await picker.count() > 0)
    await picker.locator('.ui-dialog__actions').getByRole('button', { name: '取消' }).click()

  const offline = page.getByRole('dialog', { name: '离线下载' })
  if (await offline.count() > 0)
    await offline.getByRole('button', { name: '取消' }).click()
}

test.describe('离线下载', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 375, height: 667 },
    { width: 375, height: 440 },
  ]) {
    test(`沉浸式表单无遮挡且可选择目录并提交（${viewport.width}×${viewport.height}）`, async ({ page }) => {
      const errors = watch(page)
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme: viewport.height === 667 ? 'dark' : 'light', reducedMotion: 'reduce' })
      await bootWithOffline(page)
      await page.route(/^https:\/\/115\.com\/web\/lixian\/space\?/, route => json(route, {
        state: true,
        sign: 'offline-test-sign',
        time: 1,
      }))
      const requests = record(page, /^https:\/\/115\.com\/web\/lixian\/\?.*ac=add_task_urls/)
      await page.route(/^https:\/\/115\.com\/web\/lixian\/\?.*ac=add_task_urls/, route => json(route, {
        state: true,
        result: [{ state: true }, { state: true }],
      }))

      if (viewport.width < 640)
        await page.getByRole('button', { name: '打开菜单' }).click()
      await page.getByRole('button', { name: '离线下载' }).click()
      const offline = page.getByRole('dialog', { name: '离线下载' })
      const title = offline.getByRole('heading', { name: '离线下载' })
      const input = offline.getByRole('textbox')
      const directory = offline.getByRole('button', { name: '选择保存目录，当前：云下载' })
      const confirm = offline.getByRole('button', { name: '确认', exact: true })

      await expect(offline).toHaveAttribute('data-ui-dialog-immersive', 'true')
      await expect(offline).toHaveAttribute('aria-labelledby', /.+/)
      await expect(title).toHaveAttribute('id', (await offline.getAttribute('aria-labelledby'))!)
      await expect(title).toHaveCSS('font-size', '18px')
      await expect(title).toHaveCSS('font-weight', '600')
      await expect(confirm).toHaveClass(/ui-glass-floating/)
      await expect(offline.getByRole('button', { name: '取消' })).toHaveClass(/ui-glass-floating/)
      await expect.poll(async () => {
        const heading = await title.boundingBox()
        const textbox = await input.boundingBox()
        return heading && textbox ? Math.abs(heading.x - textbox.x) : Number.POSITIVE_INFINITY
      }).toBeLessThanOrEqual(1)
      if (viewport.width < 640) {
        const handle = await offline.locator('[data-ui-dialog-drag-handle]').boundingBox()
        const heading = await title.boundingBox()
        expect(heading!.y).toBeGreaterThanOrEqual(handle!.y + handle!.height)
      }
      await expect.poll(async () => {
        const heading = await title.boundingBox()
        const textbox = await input.boundingBox()
        return !!heading && !!textbox && textbox.y >= heading.y + heading.height
      }).toBe(true)
      await input.fill('https://example.com/first.zip\nhttps://example.com/second.zip')

      const heading = await title.boundingBox()
      const action = await confirm.boundingBox()
      await offline.getByRole('link', { name: '购买配额' }).hover()
      await page.mouse.wheel(0, 600)
      await expect.poll(async () => {
        const folder = await directory.boundingBox()
        const button = await confirm.boundingBox()
        return !!folder && !!button && folder.y + folder.height <= button.y
      }).toBe(true)
      expect((await title.boundingBox())?.y).toBeCloseTo(heading!.y, 0)
      expect((await confirm.boundingBox())?.y).toBeCloseTo(action!.y, 0)
      await offline.screenshot({ path: test.info().outputPath('offline-immersive.png') })

      await directory.click()
      const picker = page.getByRole('dialog', { name: '保存到' })
      await expect(picker.getByRole('list', { name: '文件列表' })).toBeVisible()
      await picker.getByRole('button', { name: '保存到此目录', exact: true }).click()
      await expect(offline).toBeVisible()
      await expect(input).toHaveValue('https://example.com/first.zip\nhttps://example.com/second.zip')
      await confirm.click()

      await expect(page.getByText('成功添加 2 个离线下载任务', { exact: true })).toBeVisible()
      await expect(offline).toHaveCount(0)
      await expect.poll(() => requests.length).toBe(1)
      const form = new URLSearchParams(requests[0]!.postData ?? '')
      expect(form.get('wp_path_id')).toBe(CLOUD_CID)
      expect(form.get('url[0]')).toBe('https://example.com/first.zip')
      expect(form.get('url[1]')).toBe('https://example.com/second.zip')
      expect(errors).toEqual([])
    })
  }
})

test.describe('保存目录选择器', () => {
  test('空保存目录使用原有空态且仍可确认', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page, false, [{ file_id: '1001', file_name: '动漫' }])
    await page.route(FILES_RE, (route) => {
      if (new URL(route.request().url()).searchParams.get('cid') !== '1001')
        return route.fallback()
      return json(route, filesRes({ ...dirs['1001'], items: [] }, 0, 20))
    })
    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '最近保存：动漫' }).click()
    const empty = picker.locator('[data-ui-empty]')
    await expect(empty).toHaveText('暂无文件')
    await expect(empty.getByRole('button')).toHaveCount(0)
    await picker.screenshot({ path: test.info().outputPath('empty-directory.png') })
    await picker.getByRole('button', { name: '保存到此目录', exact: true }).click()
    const offline = page.getByRole('dialog', { name: '离线下载' })
    await expect(offline.getByRole('button', { name: '选择保存目录，当前：动漫' })).toBeVisible()
    await closePicker(page)
    expect(errors).toEqual([])
  })

  for (const width of [1440, 900, 375]) {
    test(`底部仅保留分页和确认操作（${width}px）`, async ({ page }) => {
      const errors = watch(page)
      await page.setViewportSize({ width, height: 900 })
      await bootWithOffline(page)
      if (width < 640)
        await page.getByRole('button', { name: '打开菜单' }).click()
      const picker = await openPicker(page)
      const actions = picker.locator('.ui-dialog__actions')
      await expect(actions).not.toContainText('保存位置')
      await expect(actions.getByRole('button', { name: /^查看保存位置/ })).toHaveCount(0)
      await expect(actions.getByRole('button', { name: '取消' })).toBeVisible()
      await expect(actions.getByRole('button', { name: '保存到此目录', exact: true })).toBeVisible()
      await expect(actions.getByRole('button', { name: '下一页' })).toBeVisible()
      await expect(picker.getByRole('button', { name: '查看路径，当前：云下载' })).toBeVisible()
      await closePicker(page)
      expect(errors).toEqual([])
    })
  }

  for (const width of [1440, 900, 375]) {
    test(`长路径优先显示当前目录并可通过路径跳转（${width}px）`, async ({ page }) => {
      const errors = watch(page)
      const name = '地球脉动 第二季（2016）2160p 中文字幕 完整收藏版'.repeat(3)
      await page.setViewportSize({ width, height: 900 })
      await bootWithOffline(page, false, [], [
        { cid: '0', name: '根目录' },
        { cid: '1001', name: '动漫' },
        { cid: '1101', name: 'BBC-Natural-History-Collection'.repeat(5) },
        { cid: CLOUD_CID, name },
      ])
      if (width < 640)
        await page.getByRole('button', { name: '打开菜单' }).click()
      const picker = await openPicker(page)
      const path = picker.locator('[data-file-browser-path]')
      const trigger = path.getByRole('button', { name: `查看路径，当前：${name}` })

      await expect(trigger).toBeVisible()
      await expect(path.getByRole('button', { name: '返回上级目录' })).toBeVisible()
      await expect.poll(() => path.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
      await picker.screenshot({ path: test.info().outputPath('directory-navigation.png') })
      await trigger.focus()
      await trigger.press('Enter')

      const panel = page.getByRole('dialog', { name: '路径', exact: true })
      const hierarchy = panel.getByRole('navigation', { name: '目录层级' })
      await expect(hierarchy).toBeVisible()
      if (width >= 640) {
        await expect.poll(async () => {
          const anchor = await trigger.boundingBox()
          const popup = await panel.boundingBox()
          return anchor && popup ? popup.width - anchor.width : Number.NEGATIVE_INFINITY
        }).toBeGreaterThanOrEqual(-1)
      }
      await expect(hierarchy.locator('[aria-current="location"]')).toContainText(name)
      await expect.poll(() => hierarchy.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
      await panel.screenshot({ path: test.info().outputPath('directory-hierarchy.png') })
      await hierarchy.getByRole('button', { name: '动漫', exact: true }).click()

      await expect(panel).toBeHidden()
      await expect(picker).toBeVisible()
      await expect(path.getByRole('button', { name: '查看路径，当前：动漫', exact: true })).toBeVisible()
      await picker.getByRole('button', { name: '搜索', exact: true }).click()
      const toolbar = picker.locator('[data-file-browser-toolbar]')
      await expect(picker.getByPlaceholder('搜索目录')).toBeVisible()
      await expect.poll(() => toolbar.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
      await toolbar.getByRole('button', { name: '取消', exact: true }).click()
      await closePicker(page)
      expect(errors).toEqual([])
    })
  }

  for (const width of [1440, 375]) {
    test(`保存目录可返回上级并在根目录禁用按钮（${width}px）`, async ({ page }) => {
      const errors = watch(page)
      await page.setViewportSize({ width, height: 900 })
      await bootWithOffline(page)
      if (width < 640)
        await page.getByRole('button', { name: '打开菜单' }).click()

      const picker = await openPicker(page)
      const navigation = picker.getByRole('group', { name: '目录导航', exact: true })
      const parent = navigation.getByRole('button', { name: '返回上级目录', exact: true })
      await expect(navigation.getByRole('button', { name: '查看路径，当前：云下载' })).toBeVisible()
      await expect(parent).toBeVisible()
      await expect(parent).toBeEnabled()
      await parent.click()

      await expect(picker).toBeVisible()
      await expect(page.getByRole('dialog', { name: '路径', exact: true })).toBeHidden()
      await expect(picker.locator('[data-file-browser-path]')).toContainText('根目录')
      await expect(parent).toBeVisible()
      await expect(parent).toBeDisabled()
      await expect(picker.getByRole('listitem').filter({ hasText: '动漫' })).toBeVisible()
      await picker.getByRole('button', { name: '保存到此目录', exact: true }).click()

      const offline = page.getByRole('dialog', { name: '离线下载' })
      await expect(offline.getByRole('button', { name: '选择保存目录，当前：根目录' })).toBeVisible()
      await closePicker(page)
      expect(errors).toEqual([])
    })
  }

  test('最近保存目录只导航到目标目录，仍由主按钮确认保存', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, FILES_RE)
    await bootWithOffline(page, false, [
      { file_id: '1001', file_name: '动漫' },
      { file_id: '1002', file_name: '电影' },
    ])

    const picker = await openPicker(page)
    const recent = picker.getByRole('navigation', { name: '位置' })
      .getByRole('button', { name: '最近保存：动漫' })
    await expect(recent).toBeVisible()
    await recent.click()

    await expect(picker).toBeVisible()
    await expect(picker.locator('[data-file-browser-path]')).toContainText('动漫')
    await expect.poll(() => requests.some(request => request.url.searchParams.get('cid') === '1001')).toBe(true)
    await picker.getByRole('button', { name: '保存到此目录', exact: true }).click()

    const offline = page.getByRole('dialog', { name: '离线下载' })
    await expect(picker).toHaveCount(0)
    await expect(offline.getByRole('button', { name: '选择保存目录，当前：动漫' })).toBeVisible()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('最近保存目录使用标准列表行展开其余项并可收起', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page, false, Array.from({ length: 11 }, (_, index) => ({
      file_id: String(3001 + index),
      file_name: `最近目录 ${String(index + 1).padStart(2, '0')}`,
    })))

    const picker = await openPicker(page)
    const locations = picker.getByRole('navigation', { name: '位置' })
    const items = locations.getByRole('button', { name: /^最近保存：/ })

    await expect(items).toHaveCount(10)
    await expect(locations.getByRole('button', { name: '最近保存：最近目录 10' })).toHaveCount(0)
    await locations.getByRole('button', { name: '显示其余 2 个最近保存目录' }).click()
    await expect(items).toHaveCount(12)
    await expect(locations.getByRole('button', { name: '最近保存：最近目录 11' })).toBeVisible()
    await locations.getByRole('button', { name: '收起最近保存目录' }).click()
    await expect(items).toHaveCount(10)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('快捷入口只导航到目标目录，仍由主按钮确认保存', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, FILES_RE)
    await bootWithOffline(page, true)

    const picker = await openPicker(page)
    const locations = picker.getByRole('navigation', { name: '位置' })
    const shortcut = locations.getByRole('button', { name: '快捷入口：电影' })
    await expect(shortcut).toBeVisible()
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    const search = picker.getByPlaceholder('搜索目录')
    await search.fill('动漫')
    await shortcut.click()

    await expect(picker).toBeVisible()
    await expect(search).toHaveValue('')
    await expect(picker.locator('[data-file-browser-path]')).toContainText('电影')
    await expect.poll(() => requests.some(request => request.url.searchParams.get('cid') === '1002')).toBe(true)
    await picker.getByRole('button', { name: '保存到此目录', exact: true }).click()

    const offline = page.getByRole('dialog', { name: '离线下载' })
    await expect(picker).toHaveCount(0)
    await expect(offline.getByRole('button', { name: '选择保存目录，当前：电影' })).toBeVisible()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('移动端通过位置入口在底部抽屉切换位置', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await bootWithOffline(page, true)

    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('dialog', { name: '导航菜单' })
      .getByRole('button', { name: '离线下载' })
      .click()
    const offline = page.getByRole('dialog', { name: '离线下载' })
    await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()
    const picker = page.getByRole('dialog', { name: '保存到' })
    await expect(picker).toBeVisible()
    await expect(picker.locator('[data-file-browser-locations="strip"]')).toHaveCount(0)
    const pickerBox = await picker.locator('[data-ui-dialog-panel]').boundingBox()
    if (!pickerBox)
      throw new Error('保存目录选择器面板未渲染')

    await picker.getByRole('button', { name: '选择位置', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: '选择位置' })
    await expect(drawer).toHaveAttribute('data-ui-drawer-placement', 'bottom')
    await expect.poll(async () => {
      const drawerBox = await drawer.locator('[data-ui-drawer-panel]').boundingBox()
      return drawerBox
        ? Math.abs(drawerBox.height - pickerBox.height)
        : Number.POSITIVE_INFINITY
    }).toBeLessThanOrEqual(1)

    const locations = drawer.getByRole('navigation', { name: '位置' })
    await expect(locations.getByRole('button', { name: '位置：根目录' })).toBeVisible()
    await locations.getByRole('button', { name: '快捷入口：电影' }).click()

    await expect(drawer).toHaveCount(0)
    await expect(picker.locator('[data-file-browser-path]')).toContainText('电影')

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('移动端工具栏只保留搜索和更多操作', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await bootWithOffline(page)

    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('dialog', { name: '导航菜单' })
      .getByRole('button', { name: '离线下载' })
      .click()
    const offline = page.getByRole('dialog', { name: '离线下载' })
    await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()

    const picker = page.getByRole('dialog', { name: '保存到' })
    const toolbar = picker.locator('[data-file-browser-toolbar]')
    await expect(toolbar.getByRole('button')).toHaveCount(2)
    await expect(toolbar.getByRole('button', { name: '搜索' })).toBeVisible()
    await toolbar.getByRole('button', { name: '更多操作' }).click()

    const drawer = page.getByRole('dialog', { name: '目录操作' })
    await expect(drawer).toHaveAttribute('data-ui-drawer-placement', 'bottom')
    await expect(drawer.getByRole('button', { name: '新建文件夹' })).toBeVisible()
    await expect(drawer.getByRole('button', { name: /^排序，当前/ })).toBeVisible()
    await expect(drawer.getByRole('radiogroup', { name: '布局' })).toBeVisible()

    await drawer.getByRole('button', { name: '关闭目录操作' }).click()
    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('首次点击云下载时进入真实的默认保存目录', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, FILES_RE)
    await bootWithOffline(page)

    await page.getByRole('button', { name: '离线下载' }).click()
    const offline = page.getByRole('dialog', { name: '离线下载' })
    await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()

    const picker = page.getByRole('dialog', { name: '保存到' })
    await expect(picker.locator('[data-file-browser-path]')).toContainText('云下载')
    await expect.poll(() => requests.some(request => request.url.searchParams.get('cid') === CLOUD_CID)).toBe(true)
    expect(errors).toEqual([])
  })

  test('点击当前目录整行打开目录选择器', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    await page.getByRole('button', { name: '离线下载' }).click()
    const offline = page.getByRole('dialog', { name: '离线下载' })
    await expect(offline.getByRole('button', { name: '选择', exact: true })).toHaveCount(0)
    await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()

    await expect(page.getByRole('dialog', { name: '保存到' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('移动端 Modal 调用栈依次挂起并恢复菜单、离线下载和目录选择器', async ({ page }) => {
    const errors = watch(page)

    await page.setViewportSize({ width: 375, height: 667 })
    await bootWithOffline(page)

    const menu = page.locator('dialog[aria-label="导航菜单"]')

    await page.getByRole('button', { name: '打开菜单' }).click()
    await expect(menu).toHaveAttribute('open')
    await menu.getByRole('button', { name: '离线下载' }).click()

    const offline = page.getByRole('dialog', { name: '离线下载', includeHidden: true })

    await expect(offline).toHaveAttribute('open')
    await expect(menu).not.toHaveAttribute('open')
    await expect(page.locator('[data-ui-modal-root][open]')).toHaveCount(1)
    await offline.getByRole('button', { name: '选择保存目录，当前：云下载' }).click()

    const picker = page.locator('dialog[aria-label="保存到"]')

    await expect(picker).toHaveAttribute('open')
    await expect(offline).not.toHaveAttribute('open')
    await expect(page.locator('[data-ui-modal-root][open]')).toHaveCount(1)
    await picker.locator('.ui-dialog__actions').getByRole('button', { name: '取消' }).click()
    await expect(picker).toHaveCount(0)
    await expect(offline).toHaveAttribute('open')
    await expect(page.locator('[data-ui-modal-root][open]')).toHaveCount(1)
    await offline.getByRole('button', { name: '取消' }).click()
    await expect(offline).toHaveCount(0)
    await expect(menu).toHaveAttribute('open')
    await expect(page.locator('[data-ui-modal-root][open]')).toHaveCount(1)
    expect(errors).toEqual([])
  })

  test('桌面标题和工具按钮共用紧凑头部', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const header = picker.locator('[data-ui-dialog-header]')
    const title = picker.getByRole('heading', { name: '保存到' })
    const toolbar = picker.locator('[data-file-browser-toolbar]')
    const path = picker.locator('[data-file-browser-path]')
    const search = toolbar.getByRole('button', { name: '搜索', exact: true })

    await expect(title).toBeVisible()
    await expect(search).toBeVisible()
    await expect(toolbar).toHaveCSS('padding-top', '0px')
    await expect(toolbar).toHaveCSS('padding-right', '24px')
    await expect(toolbar).toHaveCSS('padding-bottom', '0px')
    await expect(toolbar).toHaveCSS('padding-left', '24px')
    await expect.poll(async () => {
      const headerBox = await header.boundingBox()
      const toolbarBox = await toolbar.boundingBox()
      if (!headerBox || !toolbarBox)
        return Number.POSITIVE_INFINITY
      return toolbarBox.y - headerBox.y
    }).toBeCloseTo(0, 0)
    await expect.poll(async () => {
      const toolbarBox = await toolbar.boundingBox()
      const pathBox = await path.boundingBox()
      if (!toolbarBox || !pathBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(
        pathBox.y + pathBox.height / 2 - toolbarBox.y - toolbarBox.height / 2,
      )
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const titleBox = await title.boundingBox()
      const searchBox = await search.boundingBox()
      if (!titleBox || !searchBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(
        titleBox.y + titleBox.height / 2 - searchBox.y - searchBox.height / 2,
      )
    }).toBeLessThanOrEqual(1)

    await picker.screenshot({ path: test.info().outputPath('compact-desktop-header.png') })
    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('桌面以位置导航和目录内容组成稳定双栏', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const title = picker.getByRole('heading', { name: '保存到' })
    const rail = picker.getByRole('navigation', { name: '位置' })
    const path = picker.locator('[data-file-browser-path]')
    const list = picker.locator('.file-browser__list')
    const search = picker.getByRole('button', { name: '搜索', exact: true })

    await expect(title).toBeVisible()
    await expect(rail).toHaveAttribute('data-file-browser-locations', 'rail')
    await expect(path).toBeVisible()
    await expect(list).toBeVisible()

    await expect.poll(async () => {
      const titleBox = await title.boundingBox()
      const railBox = await rail.boundingBox()
      const pathBox = await path.boundingBox()
      const listBox = await list.boundingBox()
      const searchBox = await search.boundingBox()
      if (!titleBox || !railBox || !pathBox || !listBox || !searchBox)
        return false

      const titleInLocationColumn = titleBox.x >= railBox.x
        && titleBox.x + titleBox.width <= railBox.x + railBox.width
      const contentAfterLocationColumn = pathBox.x >= railBox.x + railBox.width
        && listBox.x >= railBox.x + railBox.width
      const headerAligned = Math.abs(
        titleBox.y + titleBox.height / 2 - pathBox.y - pathBox.height / 2,
      ) <= 1 && Math.abs(
        searchBox.y + searchBox.height / 2 - pathBox.y - pathBox.height / 2,
      ) <= 1

      return titleInLocationColumn && contentAfterLocationColumn && headerAligned
    }).toBe(true)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('桌面路径导航与文件内容保持一致的左侧留白', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const path = picker.locator('[data-file-browser-path]')
    const rail = picker.locator('[data-file-browser-locations="rail"]')
    const list = picker.locator('.file-browser__list')
    await expect(path).toBeVisible()
    await expect(rail).toBeVisible()
    await expect(list).toBeVisible()

    await expect.poll(async () => {
      const pathBox = await path.boundingBox()
      const listBox = await list.boundingBox()
      if (!pathBox || !listBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(pathBox.x - listBox.x - 24)
    }).toBeLessThanOrEqual(1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('桌面位置侧栏从统一头部下方铺到底部', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const scroll = picker.locator('[data-file-browser-scroll]')
    const header = picker.locator('[data-ui-dialog-header]')
    const backdrop = picker.locator('[data-app-file-browser-location-backdrop]')
    const rail = picker.locator('[data-file-browser-locations="rail"]')
    await expect(backdrop).toBeVisible()
    await expect(rail).toBeVisible()

    await expect.poll(async () => {
      const scrollBox = await scroll.boundingBox()
      const headerBox = await header.boundingBox()
      const backdropBox = await backdrop.boundingBox()
      const railBox = await rail.boundingBox()
      if (!scrollBox || !headerBox || !backdropBox || !railBox)
        return Number.POSITIVE_INFINITY
      return Math.max(
        Math.abs(backdropBox.x - railBox.x),
        Math.abs(backdropBox.width - railBox.width),
        Math.abs(backdropBox.y - scrollBox.y),
        Math.abs(backdropBox.y + backdropBox.height - headerBox.y - headerBox.height),
        Math.abs(railBox.y - headerBox.y - headerBox.height),
        Math.abs(railBox.y + railBox.height - scrollBox.y - scrollBox.height),
      )
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const colors = await Promise.all([backdrop, rail].map(item => item.evaluate((element) => {
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        if (!context)
          return []
        canvas.width = 1
        canvas.height = 1
        context.fillStyle = getComputedStyle(element).backgroundColor
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data]
      })))
      return {
        alpha: colors[0]?.[3],
        same: JSON.stringify(colors[0]) === JSON.stringify(colors[1]),
      }
    }).toEqual({ alpha: 255, same: true })
    await expect.poll(() => header.evaluate((element) => {
      const background = element.querySelector<HTMLElement>('[data-app-file-browser-location-backdrop]')
      const content = element.querySelector<HTMLElement>('[data-file-browser-toolbar]')
      if (!background || !content)
        return false
      return Number.parseInt(getComputedStyle(background).zIndex) > Number.parseInt(getComputedStyle(element, '::before').zIndex)
        && Number.parseInt(getComputedStyle(content).zIndex) > Number.parseInt(getComputedStyle(background).zIndex)
    })).toBe(true)

    const railY = (await rail.boundingBox())?.y
    if (railY === undefined)
      throw new Error('位置侧栏未渲染')
    await scroll.evaluate((element) => {
      element.scrollTop = 300
    })
    await expect.poll(async () => {
      const box = await rail.boundingBox()
      return box ? Math.abs(box.y - railY) : Number.POSITIVE_INFINITY
    }).toBeLessThanOrEqual(1)
    await expect(rail).toHaveJSProperty('scrollTop', 0)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('桌面底部操作区从位置侧栏分割线开始', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const rail = picker.locator('[data-file-browser-locations="rail"]')
    const actions = picker.locator('.ui-dialog__actions')

    await expect(rail).toBeVisible()
    await expect.poll(async () => {
      const railBox = await rail.boundingBox()
      const actionsBox = await actions.boundingBox()
      if (!railBox || !actionsBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(actionsBox.x - railBox.x - railBox.width)
    }).toBeLessThanOrEqual(1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('路径弹层与紧凑目录入口左对齐并可用 Escape 关闭', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1920, height: 900 })
    await bootWithOffline(page)
    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '返回上级目录' }).click()
    const trigger = picker.getByRole('button', { name: '查看路径，当前：根目录' })
    await expect(trigger).toBeVisible()
    await expect.poll(async () => (await trigger.boundingBox())?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(200)
    await trigger.click()
    const panel = page.getByRole('dialog', { name: '路径', exact: true })
    await expect(panel).toBeVisible()
    await expect.poll(async () => {
      const anchor = await trigger.boundingBox()
      const popup = await panel.boundingBox()
      return anchor && popup ? Math.abs(anchor.x - popup.x) : Number.POSITIVE_INFINITY
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => (await panel.boundingBox())?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(280)
    await picker.screenshot({ path: test.info().outputPath('root-path-alignment.png') })
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(picker).toBeVisible()
    await expect(trigger).toBeFocused()
    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('内容不足一屏时不产生垂直滚动', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await picker.getByPlaceholder('搜索目录').fill('演示视频 01.mp4')
    await expect(picker.locator('[data-file-list-total="1"]')).toBeVisible()

    const scroll = picker.locator('[data-file-browser-scroll]')
    await expect.poll(() => scroll.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('空目录状态在内容区居中', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await picker.getByPlaceholder('搜索目录').fill('不存在的目录')
    const empty = picker.locator('[data-ui-empty]')
    const content = picker.locator('.file-browser__list')
    await expect(empty).toBeVisible()
    await expect(empty).toHaveText('暂无文件')

    await expect.poll(async () => {
      const contentBox = await content.boundingBox()
      const emptyBox = await empty.boundingBox()
      if (!contentBox || !emptyBox)
        return Number.POSITIVE_INFINITY
      return Math.max(
        Math.abs(emptyBox.x + emptyBox.width / 2 - contentBox.x - contentBox.width / 2),
        Math.abs(emptyBox.y + emptyBox.height / 2 - contentBox.y - contentBox.height / 2),
      )
    }).toBeLessThanOrEqual(1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('列表和卡片顶部第一项保留 16px 间距', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const header = picker.locator('.file-browser__header')
    const first = picker.locator('[data-file-list-index="0"]')
    const scroll = picker.locator('[data-file-browser-scroll]')
    await scroll.evaluate((element) => {
      element.scrollTop = 0
    })
    await expect(first).toBeVisible()

    const ratio = async () => {
      const firstBox = await first.boundingBox()
      const headerBox = await header.boundingBox()
      const fade = await header.evaluate(element => Math.abs(Number.parseFloat(getComputedStyle(element, '::before').bottom)))
      if (!firstBox || !headerBox)
        return Number.POSITIVE_INFINITY
      return (firstBox.y - headerBox.y - headerBox.height) / fade
    }

    await expect.poll(ratio).toBeCloseTo(1, 2)
    await picker.getByRole('button', { name: '切换布局，当前列表' }).click()
    await expect(scroll.locator(':scope > [data-view-type="card"]')).toBeVisible()
    await expect(first).toBeVisible()
    await expect.poll(ratio).toBeCloseTo(1, 2)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('底部最后一项留白避开操作栏渐变', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const actions = picker.locator('.ui-dialog__actions')
    const last = picker.locator('[data-file-list-index="19"]')
    const scroll = picker.locator('[data-file-browser-scroll]')
    await scroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await expect(last).toBeVisible()

    await expect.poll(async () => {
      const actionsBox = await actions.boundingBox()
      const lastBox = await last.boundingBox()
      const fade = await actions.evaluate(element => Math.abs(Number.parseFloat(getComputedStyle(element, '::before').top)))
      if (!actionsBox || !lastBox)
        return Number.NEGATIVE_INFINITY
      return actionsBox.y - fade - lastBox.y - lastBox.height
    }).toBeGreaterThanOrEqual(-1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('搜索按钮可展开并加载搜索结果', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, SEARCH_RE)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await picker.getByPlaceholder('搜索目录').fill('动漫')

    await expect.poll(() => requests.some(request => request.url.searchParams.get('search_value') === '动漫')).toBe(true)
    await expect(picker.getByRole('listitem').filter({ hasText: '动漫 第01话.mp4' })).toBeVisible()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('新建按钮可打开新建文件夹对话框', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '新建文件夹' }).click()

    const prompt = page.getByRole('dialog').filter({ hasText: '新建文件夹' })
    await expect(prompt).toBeVisible()
    await prompt.getByRole('button', { name: '取消' }).click()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('分页按钮可切换到下一页', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, FILES_RE)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const next = picker.getByRole('button', { name: '下一页' })
    await expect(next).toBeVisible()
    await next.click()

    await expect.poll(() => requests.some(request => request.url.searchParams.get('offset') === '20')).toBe(true)
    await expect(row(page, '演示视频 21.mp4')).toBeVisible()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('桌面分页器嵌入弹窗底部并使用 glass-floating 材质', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const scroll = picker.locator('[data-file-browser-scroll]')
    const actions = picker.locator('.ui-dialog__actions')
    const pagination = actions.locator('[data-file-browser-pagination]')
    const surface = pagination.locator('.ui-glass-floating')
    const cancel = actions.getByRole('button', { name: '取消' })
    const confirm = actions.getByRole('button', { name: '保存到此目录', exact: true })

    await expect(pagination.locator('[data-ui-pagination]')).toBeVisible()
    await expect(surface).toBeVisible()
    await expect(surface).toHaveCSS('padding-top', '4px')
    await expect(cancel).toHaveClass(/ui-glass-floating/)
    await expect(confirm).toHaveClass(/ui-glass-floating/)
    await expect(pagination.getByRole('button', { name: '下一页' })).toHaveClass(/btn-sm/)
    await expect(scroll.locator('[data-file-browser-pagination]')).toHaveCount(0)
    await expect.poll(async () => {
      const actionsBox = await actions.boundingBox()
      const paginationBox = await pagination.boundingBox()
      const cancelBox = await cancel.boundingBox()
      const confirmBox = await confirm.boundingBox()
      if (!actionsBox || !paginationBox || !cancelBox || !confirmBox)
        return Number.POSITIVE_INFINITY
      const centerX = paginationBox.x + paginationBox.width / 2
      const centerY = paginationBox.y + paginationBox.height / 2
      return Math.max(
        Math.abs(centerX - actionsBox.x - actionsBox.width / 2),
        Math.abs(centerY - cancelBox.y - cancelBox.height / 2),
        Math.abs(centerY - confirmBox.y - confirmBox.height / 2),
      )
    }).toBeLessThanOrEqual(1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('移动端分页器居中位于操作按钮上方', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)
    await page.evaluate(() => localStorage.setItem('115Master_file_browser_view_type', 'card'))

    const picker = await openPicker(page)
    await page.setViewportSize({ width: 390, height: 844 })
    const actions = picker.locator('.ui-dialog__actions')
    const pagination = actions.locator('[data-file-browser-pagination]')
    const surface = pagination.locator('.ui-glass-floating')
    const cancel = actions.getByRole('button', { name: '取消' })
    const confirm = actions.getByRole('button', { name: '保存到此目录', exact: true })

    await expect(pagination.locator('[data-ui-pagination]')).toBeVisible()
    await expect(surface).toBeVisible()
    await expect(pagination.getByRole('button', { name: '下一页' })).toHaveClass(/btn-sm/)
    await expect(picker.locator('[data-file-browser-scroll] [data-file-browser-pagination]')).toHaveCount(0)
    await expect.poll(async () => {
      const actionsBox = await actions.boundingBox()
      const surfaceBox = await surface.boundingBox()
      if (!actionsBox || !surfaceBox)
        return Number.POSITIVE_INFINITY
      return surfaceBox.width / actionsBox.width
    }).toBeLessThanOrEqual(0.5)
    await expect.poll(async () => {
      const actionsBox = await actions.boundingBox()
      const surfaceBox = await surface.boundingBox()
      if (!actionsBox || !surfaceBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(
        surfaceBox.x + surfaceBox.width / 2 - actionsBox.x - actionsBox.width / 2,
      )
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const surfaceBox = await surface.boundingBox()
      const cancelBox = await cancel.boundingBox()
      const confirmBox = await confirm.boundingBox()
      if (!surfaceBox || !cancelBox || !confirmBox)
        return Number.NEGATIVE_INFINITY
      return Math.min(cancelBox.y, confirmBox.y) - surfaceBox.y - surfaceBox.height
    }).toBeGreaterThanOrEqual(8)
    await expect.poll(async () => {
      const cancelBox = await cancel.boundingBox()
      const confirmBox = await confirm.boundingBox()
      if (!cancelBox || !confirmBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(
        cancelBox.y + cancelBox.height / 2 - confirmBox.y - confirmBox.height / 2,
      )
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const cancelBox = await cancel.boundingBox()
      const confirmBox = await confirm.boundingBox()
      if (!cancelBox || !confirmBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(cancelBox.width - confirmBox.width)
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const paginationBox = await surface.boundingBox()
      const buttonBoxes = await Promise.all([cancel.boundingBox(), confirm.boundingBox()])
      if (!paginationBox || buttonBoxes.some(box => !box))
        return Number.POSITIVE_INFINITY

      return Math.max(...buttonBoxes.map((box) => {
        if (!box)
          return Number.POSITIVE_INFINITY
        return Math.max(
          0,
          Math.min(paginationBox.x + paginationBox.width, box.x + box.width)
          - Math.max(paginationBox.x, box.x),
        ) * Math.max(
          0,
          Math.min(paginationBox.y + paginationBox.height, box.y + box.height)
          - Math.max(paginationBox.y, box.y),
        )
      }))
    }).toBe(0)

    const scroll = picker.locator('[data-file-browser-scroll]')
    const last = picker.locator('[data-file-list-index="19"]')
    await scroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await expect(last).toBeVisible()
    await expect.poll(async () => {
      const actionsBox = await actions.boundingBox()
      const lastBox = await last.boundingBox()
      const fade = await actions.evaluate(element => Math.abs(Number.parseFloat(getComputedStyle(element, '::before').top)))
      if (!actionsBox || !lastBox)
        return Number.NEGATIVE_INFINITY
      return actionsBox.y - fade - lastBox.y - lastBox.height
    }).toBeGreaterThanOrEqual(-1)
    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('滚动内容穿透沉浸式头部和底部', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const header = picker.locator('.file-browser__header')
    const scroll = picker.locator('[data-file-browser-scroll]')
    const actions = picker.locator('.ui-dialog__actions')

    await scroll.evaluate((element) => {
      element.scrollTop = 96
    })

    await expect.poll(async () => {
      const headerBox = await header.boundingBox()
      const scrollBox = await scroll.boundingBox()
      if (!headerBox || !scrollBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(scrollBox.y - headerBox.y)
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const scrollBox = await scroll.boundingBox()
      const actionsBox = await actions.boundingBox()
      if (!scrollBox || !actionsBox)
        return Number.NEGATIVE_INFINITY
      return scrollBox.y + scrollBox.height - actionsBox.y - actionsBox.height
    }).toBeGreaterThanOrEqual(-1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('顶部渐变覆盖到滚动容器右缘', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const header = picker.locator('[data-ui-dialog-header]')
    const scroll = picker.locator('[data-file-browser-scroll]')

    await expect.poll(async () => {
      const headerBox = await header.boundingBox()
      const scrollBox = await scroll.boundingBox()
      const right = await header.evaluate(element => Number.parseFloat(getComputedStyle(element, '::before').right))
      if (!headerBox || !scrollBox || !Number.isFinite(right))
        return Number.POSITIVE_INFINITY
      return Math.abs(headerBox.x + headerBox.width - right - scrollBox.x - scrollBox.width)
    }).toBeLessThanOrEqual(1)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('移动端顶部渐变从拖拽手柄位置开始', async ({ page }) => {
    const errors = watch(page)

    await page.setViewportSize({ width: 390, height: 844 })
    await bootWithOffline(page)

    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('dialog', { name: '导航菜单' }).getByRole('button', { name: '离线下载' }).click()
    const offline = page.getByRole('dialog', { name: '离线下载' })

    await expect(offline).toBeVisible()
    await offline.getByRole('button', { name: '选择' }).click()
    const picker = page.getByRole('dialog', { name: '保存到' })

    await expect(picker).toBeVisible()
    const handle = picker.locator('[data-ui-dialog-drag-handle]')
    const header = picker.locator('.file-browser__header')

    await expect.poll(async () => {
      const handleBox = await handle.boundingBox()
      const headerBox = await header.boundingBox()
      const top = await header.evaluate(element => Number.parseFloat(getComputedStyle(element, '::before').top))
      if (!handleBox || !headerBox || !Number.isFinite(top))
        return Number.POSITIVE_INFINITY
      return Math.abs(headerBox.y + top - handleBox.y)
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const handleBox = await handle.boundingBox()
      if (!handleBox)
        return false
      return handle.evaluate((element, point) => {
        const target = document.elementFromPoint(point.x, point.y)
        return target === element || element.contains(target)
      }, {
        x: handleBox.x + handleBox.width / 2,
        y: handleBox.y + handleBox.height / 2,
      })
    }).toBe(true)
    await expect.poll(async () => {
      const handleBox = await handle.boundingBox()
      const panelBox = await picker.locator('[data-ui-dialog-panel]').boundingBox()
      if (!handleBox || !panelBox)
        return Number.POSITIVE_INFINITY
      return Math.abs(handleBox.x + handleBox.width / 2 - panelBox.x - panelBox.width / 2)
    }).toBeLessThanOrEqual(1)
    await expect.poll(async () => {
      const handleBox = await handle.boundingBox()
      const toolbarBox = await picker.locator('[data-file-browser-toolbar]').boundingBox()
      if (!handleBox || !toolbarBox)
        return Number.POSITIVE_INFINITY
      return handleBox.y + handleBox.height - toolbarBox.y
    }).toBeCloseTo(0, 0)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('底部渐变不覆盖滚动条', async ({ page }) => {
    const errors = watch(page)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    const scroll = picker.locator('[data-file-browser-scroll]')
    const actions = picker.locator('.ui-dialog__actions')

    await expect.poll(async () => {
      const scrollBox = await scroll.boundingBox()
      const actionsBox = await actions.boundingBox()
      const styles = await actions.evaluate((element) => {
        const scroll = element.parentElement?.querySelector<HTMLElement>('[data-file-browser-scroll]')
        return {
          right: Number.parseFloat(getComputedStyle(element, '::before').right),
          scrollbar: scroll
            ? Number.parseFloat(getComputedStyle(scroll).getPropertyValue('--ui-scrollbar-size'))
            : Number.NaN,
        }
      })
      if (!scrollBox || !actionsBox || !Number.isFinite(styles.right) || !Number.isFinite(styles.scrollbar))
        return Number.POSITIVE_INFINITY
      return actionsBox.x + actionsBox.width - styles.right
        - (scrollBox.x + scrollBox.width - styles.scrollbar)
    }).toBeLessThanOrEqual(0)

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('每页数量菜单保留公共 Popup 表面圆角', async ({ page }) => {
    const errors = watch(page)

    await bootWithOffline(page)

    const picker = await openPicker(page)

    await picker.getByRole('button', { name: '请选择页大小' }).click()
    const surface = picker.locator('[data-ui-popup][data-ui-responsive-menu="dropdown"]')

    await expect.poll(() => surface.evaluate(element => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius))).toBe(16)
    await page.getByRole('menu', { name: '请选择页大小' }).getByText('50', { exact: true }).click()

    await closePicker(page)
    expect(errors).toEqual([])
  })

  test('排序按钮可打开选项并刷新列表', async ({ page }) => {
    const errors = watch(page)
    const requests = record(page, FILES_RE)
    const orders = record(page, ORDER_RE)
    await bootWithOffline(page)

    const picker = await openPicker(page)
    await picker.getByRole('button', { name: '当前排序：名称 A–Z' }).click()
    const surface = picker.getByRole('dialog', { name: '请选择排序方式' })

    await expect.poll(() => surface.evaluate(element => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius))).toBe(16)
    await surface.getByRole('radio', { name: '最小优先' }).click()

    await expect.poll(() => orders.length).toBe(1)
    await expect.poll(() => requests.some(request => request.url.searchParams.get('o') === 'file_size')).toBe(true)

    await closePicker(page)
    expect(errors).toEqual([])
  })
})
