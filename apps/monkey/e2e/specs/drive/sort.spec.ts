import { expect, test } from '@playwright/test'
import { FILES_RE } from '../../support'
import { boot, menu, record, watch } from './helpers'

const ORDER_RE = /^https:\/\/webapi\.115\.com\/files\/order/

/** 解析 urlencoded POST body */
function body(postData: string | null) {
  return new URLSearchParams(postData ?? '')
}

test.describe('排序 / 筛选', () => {
  test('窄屏更多菜单：整合面板不溢出且排序选项单列排列', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await boot(page)

    await page.getByRole('button', { name: '更多操作' }).click()
    const sheet = page.getByRole('menu', { name: '更多操作' })
    await sheet.getByText('排序 / 筛选', { exact: true }).click()
    const group = sheet.getByRole('radiogroup', { name: '排序方式' })
    await expect(group).toBeVisible()

    const layout = await sheet.evaluate((element) => {
      const labels = [...element.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="排序方式"] label')]

      return {
        client: element.clientWidth,
        scroll: element.scrollWidth,
        x: [...new Set(labels.map(label => Math.round(label.getBoundingClientRect().x)))],
      }
    })

    expect(layout.scroll).toBeLessThanOrEqual(layout.client)
    expect(layout.x).toHaveLength(1)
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

    /** SortOptions：点「最小优先」 */
    await menu(page).getByRole('radio', { name: '最小优先' }).click()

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
    const toggle = menu(page).getByRole('checkbox')
    await expect(toggle).toBeChecked()
    await toggle.click()

    await expect.poll(() => posts.length).toBe(1)
    const form = body(posts[0].postData)
    expect(form.get('user_order')).toBe('file_name')
    expect(form.get('fc_mix')).toBe('1')

    await expect.poll(() => gets.some(r => r.url.searchParams.get('fc_mix') === '1')).toBe(true)

    expect(errors).toEqual([])
  })

  test('筛选视频：同一面板选择类别并按类型重新请求', async ({ page }) => {
    const errors = watch(page)
    const gets = record(page, FILES_RE)
    await boot(page)

    await page.getByRole('button', { name: '当前排序：名称 A–Z' }).click()
    const group = menu(page).getByRole('radiogroup', { name: '文件类型' })
    await expect(group).toBeVisible()
    await group.getByRole('radio', { name: '视频' }).click()

    await expect(page).toHaveURL(/#\/drive(?:\/0)?\?type=4/)
    await expect.poll(() => gets.some(request => request.url.searchParams.get('type') === '4')).toBe(true)
    const reload = gets.find(request => request.url.searchParams.get('type') === '4')!
    expect(reload.url.searchParams.get('offset')).toBe('0')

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
    const trigger = page.getByRole('button', { name: '当前排序：名称 A–Z' })
    await trigger.click()
    const group = menu(page).getByRole('radiogroup', { name: '文件类型' })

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
