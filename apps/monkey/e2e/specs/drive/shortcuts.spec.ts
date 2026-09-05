import { expect, test } from '@playwright/test'
import { json, SHORTCUTS_RE } from '../../support'
import { boot, menu, row, watch } from './helpers'

const MOVE_RE = /^https:\/\/webapi\.115\.com\/files\/move(?:\?|$)/
const MOVE_PROGRESS_RE = /^https:\/\/webapi\.115\.com\/files\/move_progress/

test.describe('快捷入口', () => {
  test('侧边栏显示快捷入口并可跳转到对应目录', async ({ page }) => {
    const errors = watch(page)
    await boot(page, {
      mocks: api => api.override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() !== 'GET')
          return
        return json(route, {
          state: true,
          data: {
            list: [
              { file_id: '1001', file_name: '云下载', sort: '3' },
              { file_id: '1002', file_name: '1. 🇨🇳 - Chinese', sort: '2' },
              { file_id: '1003', file_name: '2. 🇯🇵 - Japanese', sort: '1' },
            ],
          },
        })
      }),
    })

    const sidebar = page.locator('.ui-glass-panel')
    const shortcuts = sidebar.getByRole('navigation', { name: '快捷入口' })
    const shortcut = shortcuts.getByRole('link', { name: '云下载', exact: true })
    const tags = sidebar.getByRole('link', { name: '标签', exact: true })
    const heading = shortcuts.getByRole('heading', { name: '快捷入口' })
    await expect(heading).toBeVisible()
    await expect(shortcut.locator('svg')).toHaveCount(0)
    const tagsBox = await tags.boundingBox()
    const shortcutsBox = await shortcuts.boundingBox()
    expect(tagsBox).not.toBeNull()
    expect(shortcutsBox).not.toBeNull()
    expect(shortcutsBox!.y - tagsBox!.y - tagsBox!.height).toBeGreaterThanOrEqual(8)
    expect(shortcutsBox!.y - tagsBox!.y - tagsBox!.height).toBeLessThanOrEqual(32)
    const headingLeft = await heading.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getBoundingClientRect().left
    })
    const shortcutLeft = await shortcut.locator('span').evaluate(element => element.getBoundingClientRect().left)
    expect(Math.abs(headingLeft - shortcutLeft)).toBeLessThanOrEqual(1)
    const surface = await shortcuts.getByRole('list').evaluate((element) => {
      const style = getComputedStyle(element)
      return { background: style.backgroundColor, radius: Number.parseFloat(style.borderRadius) }
    })
    expect(surface.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(surface.radius).toBeGreaterThanOrEqual(12)

    await shortcut.click()

    await expect(page).toHaveURL(/#\/drive\/1001$/)
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('右键菜单可设置，ActionBar 可取消快捷入口', async ({ page }) => {
    const errors = watch(page)
    const operations: string[] = []
    let active = false
    await boot(page, {
      mocks: api => api.override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() === 'GET') {
          return json(route, {
            state: true,
            data: {
              list: active
                ? [{ file_id: '1001', file_name: '动漫', sort: '1' }]
                : [],
            },
          })
        }
        operations.push(request.postData() ?? '')
        active = new URLSearchParams(request.postData() ?? '').get('op') === 'add'
        return json(route, { state: true })
      }),
    })
    const sidebar = page.locator('.ui-glass-panel')

    await row(page, '动漫').click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: '设为快捷入口' }).click()

    await expect(sidebar.getByRole('link', { name: '动漫', exact: true })).toBeVisible()
    await row(page, '动漫').locator('input[type="checkbox"]').evaluate(input => input.click())
    await page.getByRole('button', { name: '取消快捷入口' }).click()

    await expect(sidebar.getByRole('link', { name: '动漫', exact: true })).toHaveCount(0)
    expect(operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { file_id: '1001', op: 'add' },
      { file_id: '1001', op: 'delete' },
    ])
    expect(errors).toEqual([])
  })

  test('拖拽文件到快捷入口可投放移动', async ({ page }) => {
    const errors = watch(page)
    const moves: string[] = []
    await boot(page, {
      mocks: (api) => {
        api.override(SHORTCUTS_RE, ({ route, request }) => {
          if (request.method() !== 'GET')
            return
          return json(route, {
            state: true,
            data: {
              list: [{ file_id: '1002', file_name: '电影', sort: '1' }],
            },
          })
        })
        api.override(MOVE_RE, ({ route, request }) => {
          moves.push(request.postData() ?? '')
          return json(route, { state: true })
        })
        api.override(MOVE_PROGRESS_RE, ({ route }) => json(route, { state: true, progress: 100 }))
      },
    })
    const source = row(page, '演示视频 01.mp4').locator('.cursor-grab').first()
    const target = page.locator('.ui-glass-panel').getByRole('link', { name: '电影', exact: true })
    const from = await source.boundingBox()
    const to = await target.boundingBox()
    expect(from).not.toBeNull()
    expect(to).not.toBeNull()

    await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
    await page.mouse.down()
    await page.mouse.move(from!.x + from!.width / 2 + 10, from!.y + from!.height / 2)
    await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 5 })
    await page.mouse.up()

    const dialog = page.getByRole('dialog', { name: '确认移动' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '移动', exact: true }).click()
    await expect.poll(() => moves.length).toBe(1)
    expect(Object.fromEntries(new URLSearchParams(moves[0]))).toMatchObject({ pid: '1002' })
    expect(errors).toEqual([])
  })
})
