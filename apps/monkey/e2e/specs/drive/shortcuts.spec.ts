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
    const star = sidebar.getByRole('link', { name: '星标', exact: true })
    const heading = shortcuts.getByRole('heading', { name: '快捷入口' })
    const list = shortcuts.getByRole('list')
    await expect(heading).toBeVisible()
    await expect(shortcut.locator('svg')).toHaveCount(0)
    const starBox = await star.boundingBox()
    const shortcutsBox = await shortcuts.boundingBox()
    expect(starBox).not.toBeNull()
    expect(shortcutsBox).not.toBeNull()
    expect(shortcutsBox!.y - starBox!.y - starBox!.height).toBeGreaterThanOrEqual(8)
    expect(shortcutsBox!.y - starBox!.y - starBox!.height).toBeLessThanOrEqual(32)
    const headingLeft = await heading.evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return range.getBoundingClientRect().left
    })
    const listLeft = await list.evaluate(element => element.getBoundingClientRect().left)
    expect(Math.abs(headingLeft - listLeft)).toBeLessThanOrEqual(1)
    const surface = await list.evaluate((element) => {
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

  test('悬停侧边栏快捷入口可在确认后删除且不会跳转', async ({ page }) => {
    const errors = watch(page)
    const operations: string[] = []
    let active = true
    await boot(page, {
      mocks: api => api.override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() === 'GET') {
          return json(route, {
            state: true,
            data: {
              list: active
                ? [{ file_id: '1001', file_name: '云下载', sort: '1' }]
                : [],
            },
          })
        }
        operations.push(request.postData() ?? '')
        active = false
        return json(route, { state: true })
      }),
    })

    const shortcuts = page.locator('.ui-glass-panel').getByRole('navigation', { name: '快捷入口' })
    const shortcut = shortcuts.locator('[data-app-shortcut-id="1001"]')
    const remove = shortcut.getByRole('button', { name: '删除快捷入口：云下载' })
    const url = page.url()

    await expect(remove).toHaveCSS('opacity', '0')
    await shortcut.hover()
    await expect(remove).toHaveCSS('opacity', '1')
    await remove.click()

    const dialog = page.getByRole('dialog', { name: '删除快捷入口' })
    await expect(dialog).toContainText('确定删除快捷入口“云下载”吗？文件夹本身不会被删除。')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()

    await expect(dialog).toHaveCount(0)
    await expect(shortcut).toBeVisible()
    expect(operations).toEqual([])

    await shortcut.hover()
    await remove.click()
    await dialog.getByRole('button', { name: '删除', exact: true }).click()

    await expect(shortcut).toHaveCount(0)
    expect(page.url()).toBe(url)
    expect(operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { file_id: '1001', op: 'delete' },
    ])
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

  test('拖拽手柄位于名称前方，并可重排快捷入口后自动保存', async ({ page }) => {
    const errors = watch(page)
    const operations: string[] = []
    let sorted = false
    await boot(page, {
      mocks: (api) => {
        api.override(/^https:\/\/api\.(iconify\.design|unisvg\.com|simplesvg\.com)\/ion\.json/, ({ route }) => {
          return json(route, {
            prefix: 'ion',
            width: 512,
            height: 512,
            icons: {
              'reorder-two-outline': { body: '<path fill="currentColor" d="M0 0h512v512H0z"/>' },
              'trash-outline': { body: '<path fill="currentColor" d="M0 0h512v512H0z"/>' },
            },
          })
        })
        api.override(SHORTCUTS_RE, ({ route, request }) => {
          if (request.method() === 'GET') {
            return json(route, {
              state: true,
              data: {
                list: sorted
                  ? [
                      { file_id: '1002', file_name: '1. 🇨🇳 - Chinese', sort: '2' },
                      { file_id: '1003', file_name: '2. 🇯🇵 - Japanese', sort: '1' },
                      { file_id: '1001', file_name: '云下载', sort: '0.99' },
                    ]
                  : [
                      { file_id: '1001', file_name: '云下载', sort: '3' },
                      { file_id: '1002', file_name: '1. 🇨🇳 - Chinese', sort: '2' },
                      { file_id: '1003', file_name: '2. 🇯🇵 - Japanese', sort: '1' },
                    ],
              },
            })
          }
          operations.push(request.postData() ?? '')
          sorted = true
          return json(route, { state: true })
        })
      },
    })

    const shortcuts = page.locator('.ui-glass-panel').getByRole('navigation', { name: '快捷入口' })
    const source = shortcuts.getByRole('button', { name: '拖动快捷入口：云下载' })
    const sourceLink = shortcuts.getByRole('link', { name: '云下载', exact: true })
    const sourceLabel = sourceLink.locator('span')
    const remove = shortcuts.getByRole('button', { name: '删除快捷入口：云下载' })
    const target = shortcuts.getByRole('link', { name: '2. 🇯🇵 - Japanese', exact: true })
    const handleBox = await source.boundingBox()
    const linkBox = await sourceLink.boundingBox()
    const idleLabelBox = await sourceLabel.boundingBox()
    const removeBox = await remove.boundingBox()
    expect(handleBox).not.toBeNull()
    expect(linkBox).not.toBeNull()
    expect(idleLabelBox).not.toBeNull()
    expect(removeBox).not.toBeNull()
    expect(Math.abs(idleLabelBox!.x - linkBox!.x - 12)).toBeLessThanOrEqual(1)
    await expect(source.locator('svg')).toHaveCSS('width', '24px')
    await expect(source.locator('svg')).toHaveCSS('height', '24px')
    await expect(remove.locator('svg')).toHaveCSS('width', '16px')
    await expect(remove.locator('svg')).toHaveCSS('height', '16px')
    expect(handleBox!.width).toBe(28)
    expect(handleBox!.height).toBe(28)
    expect(removeBox!.width).toBe(28)
    expect(removeBox!.height).toBe(28)
    await expect(source).toHaveCSS('opacity', '0')
    await source.hover()
    await expect(source).toHaveCSS('opacity', '1')
    await expect.poll(async () => {
      const labelBox = await sourceLabel.boundingBox()
      return Math.round(labelBox!.x - idleLabelBox!.x)
    }).toBe(24)
    const labelBox = await sourceLabel.boundingBox()
    expect(handleBox!.x + handleBox!.width).toBeLessThanOrEqual(labelBox!.x)
    expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(removeBox!.x)
    const targetRing = await target.evaluate(element => getComputedStyle(element).boxShadow)
    const list = shortcuts.getByRole('list')
    const listHeight = await list.evaluate(element => Math.round(element.getBoundingClientRect().height))
    const sourceItem = shortcuts.locator('[data-app-shortcut-id="1001"]')
    const sourceItemBox = await sourceItem.boundingBox()
    const from = await source.boundingBox()
    expect(sourceItemBox).not.toBeNull()
    expect(from).not.toBeNull()

    await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
    await page.mouse.down()
    await page.mouse.move(from!.x + from!.width / 2 + 10, from!.y + from!.height / 2)
    const ghost = page.locator('[data-ui-dnd-cursor] + div > div')
    const ghostBox = await ghost.boundingBox()
    expect(ghostBox).not.toBeNull()
    expect(Math.abs(ghostBox!.x - sourceItemBox!.x - 10)).toBeLessThanOrEqual(2)
    expect(Math.abs(ghostBox!.y - sourceItemBox!.y)).toBeLessThanOrEqual(2)
    await expect(ghost).toHaveCSS('border-top-width', '0px')
    const sourceRow = shortcuts.locator('[data-app-shortcut-sort-source="true"]')
    const to = await target.boundingBox()
    expect(to).not.toBeNull()
    await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 5 })

    await expect(ghost).toContainText('云下载')
    await expect(shortcuts.locator('[data-shortcut-sort-preview="true"]')).toHaveCount(0)
    await expect.poll(() => shortcuts.getByRole('link').allTextContents()).toEqual([
      '1. 🇨🇳 - Chinese',
      '2. 🇯🇵 - Japanese',
      '云下载',
    ])
    expect(await list.evaluate(element => Math.round(element.getBoundingClientRect().height))).toBe(listHeight)
    await expect(sourceRow).toHaveCSS('opacity', '0')
    expect(await target.evaluate(element => getComputedStyle(element).boxShadow)).toBe(targetRing)
    expect(await shortcuts.locator('[data-app-shortcut-id="1002"]').evaluate(element => Number.parseFloat(getComputedStyle(element).transitionDuration))).toBeGreaterThan(0)

    await page.mouse.up()
    await expect.poll(() => operations.length).toBe(1)

    await expect.poll(() => shortcuts.getByRole('link').allTextContents()).toEqual([
      '1. 🇨🇳 - Chinese',
      '2. 🇯🇵 - Japanese',
      '云下载',
    ])
    expect(operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { file_id: '1001', op: 'sort', sort: '0.99' },
    ])
    expect(errors).toEqual([])
  })
})
