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

  test('窄屏更多面板分组显示当前状态并进入独立二级页', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await boot(page)

    await page.getByRole('button', { name: '更多操作' }).click()
    const sheet = page.getByRole('dialog', { name: '更多操作' })
    await expect(sheet).toHaveAttribute('data-ui-dialog-immersive', 'true')
    await expect(sheet).toHaveAttribute('data-ui-dialog-placement', 'bottom')
    await expect(sheet.getByRole('heading', { level: 2, name: '更多操作' })).toBeVisible()
    const close = sheet.getByRole('button', { name: '关闭更多操作' })
    await expect(close).toHaveClass(/ui-glass-floating/)
    await expect(close).toHaveClass(/btn-circle/)
    const top = await close.evaluate((button) => {
      const header = button.parentElement!
      return {
        border: getComputedStyle(header).borderBottomWidth,
        fade: getComputedStyle(header, '::before').backgroundImage,
      }
    })
    expect(top.border).toBe('0px')
    expect(top.fade).toContain('linear-gradient')
    const settings = sheet.getByRole('group', { name: '更多操作设置' })

    const names = await settings.getByRole('button').evaluateAll(buttons => (
      buttons.map(button => button.getAttribute('aria-label'))
    ))
    expect(names).toEqual([
      '标签筛选，未选择',
      '排序，当前名称 A–Z',
      '文件类型，当前全部',
      '每页数量，当前256项',
    ])
    await expect(settings.getByRole('radiogroup', { name: '布局' })).toBeVisible()
    await expect(settings.getByRole('radio', { name: '卡片' })).toHaveAttribute('aria-checked', 'true')
    const panel = sheet.locator('[data-ui-dialog-panel]')
    const widths = await sheet.evaluate(element => ({
      navigation: Math.round(element.querySelector<HTMLElement>('[data-ui-navigation-stack]')!.getBoundingClientRect().width),
      panel: Math.round(element.querySelector<HTMLElement>('[data-ui-dialog-panel]')!.getBoundingClientRect().width),
    }))
    expect(widths.panel - widths.navigation).toBeLessThanOrEqual(2)
    const height = await panel.evaluate(element => Math.round(element.getBoundingClientRect().height))

    await settings.getByRole('button', { name: '排序，当前名称 A–Z' }).click()
    await expect(sheet.getByRole('heading', { level: 2, name: '排序' })).toBeVisible()
    const back = sheet.getByRole('button', { name: '返回更多操作' })
    await expect(back).toHaveClass(/ui-glass-floating/)
    await expect(back).toHaveClass(/btn-circle/)
    await expect(sheet.getByRole('radiogroup', { name: '排序方式' })).toBeVisible()
    await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().height))).toBe(height)
    await expect(settings).toHaveCount(0)

    await sheet.getByRole('button', { name: '返回更多操作' }).click()
    await expect(sheet.getByRole('heading', { level: 2, name: '更多操作' })).toBeVisible()
    await expect(settings).toBeVisible()
    expect(errors).toEqual([])
  })

  test('窄屏通过更多选择多个标签并用胶囊编辑或清除', async ({ page }) => {
    const errors = watch(page)
    const searches = record(page, SEARCH_RE)
    await page.setViewportSize({ width: 375, height: 1024 })
    await boot(page, {
      mocks: api => api.override(LABEL_RE, ({ route }) => json(route, {
        state: true,
        data: {
          total: 20,
          list: [
            { id: '1', name: '电影', color: '#FF4B30' },
            { id: '2', name: '4K', color: '#2670FC' },
            ...Array.from({ length: 18 }, (_, index) => ({
              id: String(index + 3),
              name: `标签 ${index + 3}`,
              color: '#CCCCCC',
            })),
          ],
        },
      })),
    })

    await page.getByRole('button', { name: '更多操作' }).click()
    const more = page.getByRole('dialog', { name: '更多操作' })
    await more.getByRole('button', { name: '标签筛选，未选择' }).click()
    const sheet = more
    const cancel = sheet.getByRole('button', { name: '取消' })
    const apply = sheet.getByRole('button', { name: '应用筛选' })
    await expect(cancel).toHaveClass(/ui-glass-floating/)
    await expect(apply).toHaveClass(/ui-glass-floating/)
    const bottom = await cancel.evaluate((button) => {
      const footer = button.closest('footer')!
      return {
        border: getComputedStyle(footer).borderTopWidth,
        fade: getComputedStyle(footer, '::before').backgroundImage,
        paddingBottom: getComputedStyle(footer).paddingBottom,
        position: getComputedStyle(footer).position,
      }
    })
    expect(bottom.border).toBe('0px')
    expect(bottom.fade).toContain('linear-gradient')
    expect(bottom.paddingBottom).toBe('20px')
    expect(bottom.position).toBe('absolute')
    const selected = sheet.getByText('已选 0 个', { exact: true })
    await expect.poll(async () => {
      const [selectedBox, cancelBox, applyBox] = await Promise.all([
        selected.boundingBox(),
        cancel.boundingBox(),
        apply.boundingBox(),
      ])
      if (!selectedBox || !cancelBox || !applyBox)
        return null
      return {
        countAboveButtons: Math.min(cancelBox.y, applyBox.y) - selectedBox.y - selectedBox.height >= 8,
        equalButtonWidths: Math.abs(cancelBox.width - applyBox.width) <= 1,
        sameButtonRow: Math.abs(cancelBox.y - applyBox.y) <= 1,
      }
    }).toEqual({
      countAboveButtons: true,
      equalButtonWidths: true,
      sameButtonRow: true,
    })
    await expect.poll(async () => {
      const panel = await sheet.locator('[data-ui-dialog-panel]').boundingBox()
      const button = await apply.boundingBox()
      if (!panel || !button)
        return Number.POSITIVE_INFINITY
      return panel.y + panel.height - button.y - button.height
    }).toBeCloseTo(21, 0)
    await expect.poll(() => sheet.locator('*').evaluateAll(elements => elements.filter((element) => {
      const style = getComputedStyle(element)
      return /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1
    }).length)).toBe(1)
    await sheet.getByRole('checkbox', { name: '电影' }).check()
    await sheet.getByRole('checkbox', { name: '4K' }).check()
    await sheet.getByRole('button', { name: '应用筛选' }).click()

    await expect(page).toHaveURL(/tags=1,2/)
    await expect.poll(() => searches.length).toBe(1)
    expect(searches[0]!.url.searchParams.get('file_label')).toBe('1,2')

    const chip = page.getByRole('button', { name: '编辑标签筛选，已选2个' })
    await expect(chip).toHaveText('标签 2')
    await chip.click()
    const editor = page.getByRole('dialog', { name: '标签筛选' })
    await expect(editor.getByRole('checkbox', { name: '电影' })).toBeChecked()
    await editor.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: '清除标签筛选' }).click()
    await expect(page).not.toHaveURL(/tags=/)
    await expect(chip).toHaveCount(0)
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
