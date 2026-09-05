import { expect, test } from '@playwright/test'
import { FILES_RE, json } from '../../support'
import { boot, record, watch } from './helpers'

const ORDER_RE = /^https:\/\/webapi\.115\.com\/files\/order/
const LABEL_RE = /^https:\/\/webapi\.115\.com\/label\/list/
const SEARCH_RE = /^https:\/\/webapi\.115\.com\/files\/search/

/** 解析 urlencoded POST body */
function body(postData: string | null) {
  return new URLSearchParams(postData ?? '')
}

test.describe('排序 / 筛选', () => {
  test('通过独立标签入口选择多个标签并一次应用', async ({ page }) => {
    const errors = watch(page)
    const searches = record(page, SEARCH_RE)
    await boot(page, {
      mocks: api => api.override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 2,
          list: [
            { id: '1', name: '电影', color: '#FF4B30' },
            { id: '2', name: '4K', color: '#2670FC' },
          ],
        },
      })),
    })

    await page.getByRole('button', { name: '筛选标签，未选择' }).click()
    const panel = page.getByRole('dialog', { name: '标签筛选' })
    await panel.getByRole('checkbox', { name: '电影' }).check()
    await panel.getByRole('checkbox', { name: '4K' }).check()

    await expect(page).not.toHaveURL(/tags=/)
    await panel.getByRole('button', { name: '应用筛选' }).click()

    await expect(page).toHaveURL(/tags=1,2/)
    await expect.poll(() => searches.length).toBe(1)
    expect(searches[0]!.url.searchParams.get('file_label')).toBe('1,2')
    expect(errors).toEqual([])
  })

  test('窄屏更多面板：筛选标题独占一行且排序选项成对排列', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await boot(page)

    await page.getByRole('button', { name: '更多操作' }).click()
    await expect.poll(() => errors).toEqual([])
    const sheet = page.getByRole('dialog', { name: '更多操作' })
    await sheet.getByText('排序 / 筛选', { exact: true }).click()
    await expect(sheet.getByRole('heading', { name: '排序 / 筛选' })).toBeVisible()
    await expect(sheet.getByRole('menu')).toHaveCount(0)
    await expect(sheet.locator('li')).toHaveCount(0)

    const group = sheet.getByRole('radiogroup', { name: '排序方式' })
    const filters = sheet.getByRole('radiogroup', { name: '文件类型' })
    const heading = sheet.getByRole('heading', { name: '筛选', exact: true })
    await expect(group).toBeVisible()

    const layout = await sheet.evaluate((element) => {
      const labels = [...element.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="排序方式"] label')]
      const categories = [...element.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="文件类型"] [role="radio"]')]
      const radios = labels.flatMap(label => [...label.querySelectorAll<HTMLInputElement>('input[type="radio"]')])
      const toggle = element.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      const selected = labels.find(label => label.querySelector<HTMLInputElement>('input[type="radio"]')?.checked)!

      return {
        client: element.clientWidth,
        scroll: element.scrollWidth,
        filter: {
          height: [...new Set(categories.map(category => Math.round(category.getBoundingClientRect().height)))],
          x: [...new Set(categories.map(category => Math.round(category.getBoundingClientRect().x)))],
          y: [...new Set(categories.map(category => Math.round(category.getBoundingClientRect().y)))],
        },
        radio: [...new Set(radios.map(radio => Math.round(radio.getBoundingClientRect().width)))],
        selectedBorder: getComputedStyle(selected).borderTopColor,
        sort: {
          height: [...new Set(labels.map(label => Math.round(label.getBoundingClientRect().height)))],
          x: [...new Set(labels.map(label => Math.round(label.getBoundingClientRect().x)))],
        },
        toggle: {
          height: Math.round(toggle.getBoundingClientRect().height),
          width: Math.round(toggle.getBoundingClientRect().width),
        },
      }
    })

    expect(layout.scroll).toBeLessThanOrEqual(layout.client)
    expect(layout.filter.x).toHaveLength(4)
    expect(layout.filter.y).toHaveLength(2)
    expect(layout.filter.height).toEqual([44])
    expect(layout.sort.x).toHaveLength(2)
    expect(layout.sort.height).toEqual([44])
    expect(layout.radio).toEqual([18])
    expect(layout.toggle).toEqual({ height: 20, width: 36 })
    expect(layout.selectedBorder).toBe('rgba(0, 0, 0, 0)')

    const headingBox = await heading.boundingBox()
    const filtersBox = await filters.boundingBox()
    expect(headingBox!.y + headingBox!.height).toBeLessThanOrEqual(filtersBox!.y)
    expect(errors).toEqual([])
  })

  test('窄屏通过独立入口选择多个标签', async ({ page }) => {
    const errors = watch(page)
    const searches = record(page, SEARCH_RE)
    await page.setViewportSize({ width: 375, height: 812 })
    await boot(page, {
      mocks: api => api.override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 2,
          list: [
            { id: '1', name: '电影', color: '#FF4B30' },
            { id: '2', name: '4K', color: '#2670FC' },
          ],
        },
      })),
    })

    await page.getByRole('button', { name: '筛选标签，未选择' }).click()
    const sheet = page.getByRole('dialog', { name: '标签筛选' })
    await sheet.getByRole('checkbox', { name: '电影' }).check()
    await sheet.getByRole('checkbox', { name: '4K' }).check()
    await sheet.getByRole('button', { name: '应用筛选' }).click()

    await expect(page).toHaveURL(/tags=1,2/)
    await expect.poll(() => searches.length).toBe(1)
    expect(searches[0]!.url.searchParams.get('file_label')).toBe('1,2')
    expect(errors).toEqual([])
  })

  test('切换排序：持久化到 /files/order 并按新排序重新请求', async ({ page }) => {
    const errors = watch(page)
    const gets = record(page, FILES_RE)
    const posts = record(page, ORDER_RE)
    await boot(page)

    /** mock 响应 order=file_name/asc=1 → 排序按钮回显「名称 A–Z」 */
    const trigger = page.getByRole('button', { name: '当前排序：名称 A–Z' })
    await expect(trigger).toBeVisible()
    await trigger.click()

    const panel = page.getByRole('dialog', { name: '请选择排序方式' })
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: '标签' })).toHaveCount(0)
    await expect(panel.locator('.menu')).toHaveCount(0)
    await expect(panel.locator('li')).toHaveCount(0)
    await panel.getByRole('radio', { name: '最小优先' }).click()

    /** changeSort 先 POST /files/order 持久化 */
    await expect.poll(() => posts.length).toBe(1)
    const form = body(posts[0].postData)
    expect(form.get('file_id')).toBe('0')
    expect(form.get('user_order')).toBe('file_size')
    expect(form.get('user_asc')).toBe('1')
    expect(form.get('fc_mix')).toBe('0')

    /** 再按新排序重新请求列表 */
    await expect.poll(() => gets.some(r => r.url.searchParams.get('o') === 'file_size')).toBe(true)
    const reload = gets.find(r => r.url.searchParams.get('o') === 'file_size')!
    expect(reload.url.searchParams.get('asc')).toBe('1')
    expect(reload.url.searchParams.get('offset')).toBe('0')

    expect(errors).toEqual([])
  })

  test('目录置顶开关：fc_mix 翻转后持久化并重新请求', async ({ page }) => {
    const errors = watch(page)
    const gets = record(page, FILES_RE)
    const posts = record(page, ORDER_RE)
    await boot(page)

    await page.getByRole('button', { name: '当前排序：名称 A–Z' }).click()
    /** fc_mix=0 → 目录置顶 toggle 初始勾选；点击翻转为混排 */
    const toggle = page.getByRole('dialog', { name: '请选择排序方式' }).getByRole('checkbox')
    await expect(toggle).toBeChecked()
    await toggle.click()

    await expect.poll(() => posts.length).toBe(1)
    const form = body(posts[0].postData)
    expect(form.get('user_order')).toBe('file_name')
    expect(form.get('fc_mix')).toBe('1')

    await expect.poll(() => gets.some(r => r.url.searchParams.get('fc_mix') === '1')).toBe(true)

    expect(errors).toEqual([])
  })

  test('筛选视频：通过独立筛选入口按类型重新请求', async ({ page }) => {
    const errors = watch(page)
    const gets = record(page, FILES_RE)
    await boot(page)

    const trigger = page.getByRole('button', { name: '筛选文件类型，当前全部' })
    await expect(trigger).toHaveAttribute('data-app-filter-icon', 'ion:funnel-outline')
    await trigger.click()
    const group = page.getByRole('dialog', { name: '文件类型筛选' }).getByRole('radiogroup', { name: '文件类型' })
    await expect(group).toBeVisible()
    await group.getByRole('radio', { name: '视频' }).click()

    await expect(page).toHaveURL(/#\/drive(?:\/0)?\?type=4/)
    await expect.poll(() => gets.some(request => request.url.searchParams.get('type') === '4')).toBe(true)
    const reload = gets.find(request => request.url.searchParams.get('type') === '4')!
    expect(reload.url.searchParams.get('offset')).toBe('0')
    const active = page.getByRole('button', { name: '筛选文件类型，当前视频' })
    await expect(active).toHaveAttribute('data-app-filter-icon', 'ion:film')
    await expect(active.locator('.bg-primary.rounded-full')).toHaveCount(0)

    expect(errors).toEqual([])
  })

  test('筛选类别：支持图示八类并可切回全部', async ({ page }) => {
    const errors = watch(page)
    const gets = record(page, FILES_RE)
    await boot(page)

    const categories = [
      ['全部', null],
      ['视频', '4'],
      ['音频', '3'],
      ['图片', '2'],
      ['文档', '1'],
      ['软件', '6'],
      ['压缩包', '5'],
      ['其他', '99'],
    ] as const
    const trigger = page.getByRole('button', { name: /^筛选文件类型/ })
    await trigger.click()
    const group = page.getByRole('dialog', { name: '文件类型筛选' }).getByRole('radiogroup', { name: '文件类型' })

    expect(await group.getByRole('radio').allTextContents()).toEqual(categories.map(([name]) => name))

    for (const [name, type] of categories.slice(1)) {
      await group.getByRole('radio', { name }).click()
      await expect.poll(() => gets.at(-1)?.url.searchParams.get('type')).toBe(type)
      await trigger.click()
    }

    await group.getByRole('radio', { name: '全部' }).click()
    await expect.poll(() => gets.at(-1)?.url.searchParams.get('type')).toBeNull()
    await expect(page).not.toHaveURL(/type=/)

    expect(errors).toEqual([])
  })
})
