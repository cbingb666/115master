import { expect, test } from '@playwright/test'
import { json, SHORTCUTS_RE } from '../../support'
import { boot, menu, watch } from './helpers'

const LABEL_RE = /^https:\/\/webapi\.115\.com\/label\/list/
const SEARCH_RE = /^https:\/\/webapi\.115\.com\/files\/search/

test('快捷入口和标签标题依次吸顶，吸顶后仍可新建标签', async ({ page }, info) => {
  const errors = watch(page)
  await boot(page, {
    mocks: api => api
      .override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() !== 'GET')
          return
        return json(route, {
          state: true,
          data: {
            list: Array.from({ length: 18 }, (_, index) => ({
              file_id: String(1001 + index),
              file_name: `文件夹 ${index + 1}`,
              sort: String(18 - index),
            })),
          },
        })
      })
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 20,
          list: Array.from({ length: 20 }, (_, index) => ({
            id: String(index + 1),
            name: `标签 ${index + 1}`,
            color: '#2670FC',
          })),
        },
      })),
  })

  const region = page.locator('.ui-glass-panel').getByRole('region', { name: '快捷入口和标签' })
  const shortcuts = region.getByRole('navigation', { name: '快捷入口' })
  const heading = shortcuts.getByRole('heading', { name: '快捷入口' })
  const tags = region.getByRole('navigation', { name: '标签' })
  const label = tags.getByRole('heading', { name: '标签', exact: true })
  const add = tags.getByRole('button', { name: '新建标签' })
  const top = (await region.boundingBox())!.y

  await region.evaluate(element => element.scrollTo({ top: 180 }))
  await expect.poll(async () => (await heading.boundingBox())!.y).toBeGreaterThanOrEqual(top)
  await expect.poll(async () => (await heading.boundingBox())!.y).toBeLessThan(top + 16)
  await expect.poll(async () => (await shortcuts.getByRole('link').first().boundingBox())!.y).toBeLessThan(top)
  await region.screenshot({ path: info.outputPath('shortcuts-sticky.png') })

  await region.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
  await expect.poll(async () => (await label.boundingBox())!.y).toBeGreaterThanOrEqual(top)
  await expect.poll(async () => (await label.boundingBox())!.y).toBeLessThan(top + 16)
  await expect.poll(async () => (await heading.boundingBox())!.y).toBeLessThan(top)
  expect((await add.boundingBox())!.y).toBeGreaterThanOrEqual(top)
  expect((await add.boundingBox())!.y).toBeLessThan(top + 16)
  await region.screenshot({ path: info.outputPath('tags-sticky.png') })

  await add.click()
  const dialog = page.getByRole('dialog', { name: '新建标签' })
  await expect(dialog.getByRole('textbox', { name: '名称' })).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  expect(errors).toEqual([])
})

test('侧边栏固定主导航和容量信息，快捷入口与标签隐藏滚动条并按滚动方向渐隐', async ({ page }) => {
  const errors = watch(page)
  const labels = [
    { id: '1', name: '电影', color: '#FF4B30' },
    ...Array.from({ length: 30 }, (_, index) => ({
      id: String(index + 2),
      name: `标签 ${index + 2}`,
      color: '#2670FC',
    })),
  ]
  await boot(page, {
    mocks: api => api
      .override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: { total: labels.length, list: labels },
      }))
      .override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() !== 'GET')
          return
        return json(route, {
          state: true,
          data: { list: [{ file_id: '1001', file_name: '云下载', sort: '1' }] },
        })
      }),
  })

  const sidebar = page.locator('.ui-glass-panel')
  const region = sidebar.getByRole('region', { name: '快捷入口和标签' })
  const separator = sidebar.getByRole('separator', { name: '快捷入口和标签' })
  const shortcuts = region.getByRole('navigation', { name: '快捷入口' })
  const tags = region.getByRole('navigation', { name: '标签' })
  const root = sidebar.getByRole('link', { name: '根目录', exact: true })
  const progress = sidebar.getByRole('progressbar')
  const last = tags.getByRole('link', { name: '标签 31', exact: true })

  await expect(tags.getByRole('link', { name: '管理标签' })).toHaveCount(0)
  await expect(region).toHaveCSS('overflow-y', 'auto')
  await expect(region).toHaveCSS('scrollbar-width', 'none')
  await expect(region).toHaveCSS('mask-image', /linear-gradient\(rgb\(0, 0, 0\), .*rgba\(0, 0, 0, 0\)\)$/)
  await expect(region.getByRole('separator', { name: '快捷入口和标签' })).toHaveCount(0)
  await expect(tags.getByRole('list')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(region.getByRole('link', { name: '根目录', exact: true })).toHaveCount(0)
  await expect(region.getByRole('progressbar')).toHaveCount(0)

  const panelBox = await sidebar.boundingBox()
  const regionBox = await region.boundingBox()
  const separatorBox = await separator.boundingBox()
  const shortcutsBox = await shortcuts.boundingBox()
  const tagsBox = await tags.boundingBox()
  const rootBox = await root.boundingBox()
  const progressBox = await progress.boundingBox()
  const lastBox = await last.boundingBox()
  expect(panelBox).not.toBeNull()
  expect(regionBox).not.toBeNull()
  expect(separatorBox).not.toBeNull()
  expect(shortcutsBox).not.toBeNull()
  expect(tagsBox).not.toBeNull()
  expect(rootBox).not.toBeNull()
  expect(progressBox).not.toBeNull()
  expect(lastBox).not.toBeNull()
  expect(Math.abs(panelBox!.x + panelBox!.width - regionBox!.x - regionBox!.width - 8)).toBeLessThanOrEqual(1)
  expect(shortcutsBox!.y).toBeLessThan(tagsBox!.y)

  await region.focus()
  await page.keyboard.press('PageDown')
  // 桌面顶部 24px 保留给吸顶标题，渐变从标题下方开始。
  await expect(region).toHaveCSS('mask-image', /linear-gradient\(rgb\(0, 0, 0\), rgb\(0, 0, 0\) 24px, rgba\(0, 0, 0, 0\) 24px, .*rgba\(0, 0, 0, 0\)\)$/)
  await page.keyboard.press('End')
  await expect.poll(() => region.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect(region).toHaveCSS('mask-image', /linear-gradient\(rgb\(0, 0, 0\), rgb\(0, 0, 0\) 24px, rgba\(0, 0, 0, 0\) 24px, .*rgb\(0, 0, 0\)\)$/)
  const afterRoot = await root.boundingBox()
  const afterSeparator = await separator.boundingBox()
  const afterProgress = await progress.boundingBox()
  const afterLast = await last.boundingBox()
  expect(afterRoot!.y).toBe(rootBox!.y)
  expect(afterSeparator!.y).toBe(separatorBox!.y)
  expect(afterProgress!.y).toBe(progressBox!.y)
  expect(afterLast!.y).toBeLessThan(lastBox!.y)

  await page.setViewportSize({ width: 1440, height: 1800 })
  await expect(region).toHaveCSS('mask-image', 'none')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(region).toHaveCSS('mask-image', /linear-gradient\(rgb\(0, 0, 0\), .*rgba\(0, 0, 0, 0\)\)$/)
  expect(errors).toEqual([])
})

test('侧边栏显示标签列表、移除原标签入口并可按单标签筛选', async ({ page }) => {
  const errors = watch(page)
  const searches: URL[] = []
  await boot(page, {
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
        searches.push(url)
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

  const sidebar = page.locator('.ui-glass-panel')
  const tags = sidebar.getByRole('navigation', { name: '标签' })
  await expect(sidebar.getByRole('link', { name: '标签', exact: true })).toHaveCount(0)
  await expect(tags.getByRole('list').getByRole('link')).toHaveText(['电影', '4K'])

  await tags.getByRole('link', { name: '电影', exact: true }).click()

  await expect(page).toHaveURL(/#\/drive\?tags=1$/)
  await expect.poll(() => searches.length).toBe(1)
  expect(searches[0]!.searchParams.get('file_label')).toBe('1')
  await expect(tags.locator('[aria-current="page"]')).toHaveText('电影')
  expect(errors).toEqual([])
})

test('侧边栏标签标题右侧可以新建标签', async ({ page }) => {
  const errors = watch(page)
  await boot(page, {
    mocks: api => api.override(LABEL_RE, ({ route }) => json(route, {
      state: true,
      data: {
        total: 1,
        list: [{ id: '1', name: '电影', color: '#FF4B30' }],
      },
    })),
  })

  const tags = page.locator('.ui-glass-panel').getByRole('navigation', { name: '标签' })
  const headingBox = await tags.getByRole('heading', { name: '标签' }).boundingBox()
  const add = tags.getByRole('button', { name: '新建标签' })
  const addBox = await add.boundingBox()
  expect(headingBox).not.toBeNull()
  expect(addBox).not.toBeNull()
  expect(addBox!.x).toBeGreaterThan(headingBox!.x + headingBox!.width)

  await add.click()

  const dialog = page.getByRole('dialog', { name: '新建标签' })
  await expect(dialog.getByRole('textbox', { name: '名称' })).toHaveValue('')
  await dialog.getByRole('button', { name: '取消' }).click()
  expect(errors).toEqual([])
})

test('右键侧边栏标签可编辑或删除标签', async ({ page }) => {
  const errors = watch(page)
  await boot(page, {
    mocks: api => api.override(LABEL_RE, ({ route }) => json(route, {
      state: true,
      data: {
        total: 1,
        list: [{ id: '1', name: '电影', color: '#FF4B30' }],
      },
    })),
  })

  const tag = page.locator('.ui-glass-panel').getByRole('navigation', { name: '标签' }).getByRole('link', { name: '电影', exact: true })
  await tag.click({ button: 'right' })
  await expect(menu(page).getByRole('menuitem')).toHaveText(['编辑', '删除'])

  await menu(page).getByRole('menuitem', { name: '编辑' }).click()
  const edit = page.getByRole('dialog', { name: '编辑标签' })
  await expect(edit.getByRole('textbox', { name: '名称' })).toHaveValue('电影')
  await edit.getByRole('button', { name: '取消' }).click()

  await tag.click({ button: 'right' })
  await menu(page).getByRole('menuitem', { name: '删除' }).click()
  const remove = page.getByRole('dialog', { name: '删除标签' })
  await expect(remove).toContainText('确定删除「电影」吗？')
  await remove.getByRole('button', { name: '取消' }).click()
  expect(errors).toEqual([])
})
