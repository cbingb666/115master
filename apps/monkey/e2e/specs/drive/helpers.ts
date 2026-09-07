import type { Locator, Page, Request } from '@playwright/test'
import type { HarnessOptions } from '../../support'
import { expect } from '@playwright/test'
import { MASTER_URL, setupHarness } from '../../support'

export { watch } from '../../support'

export interface BootOptions extends HarnessOptions {
  /** 应用层 localStorage 预设（pageSize / 视图等 useStorage 键） */
  storage?: Record<string, string>
}

/** 装配 harness 并进入 MASTER 网盘页，等首屏列表渲染完成 */
export async function boot(page: Page, options: BootOptions = {}) {
  await setupHarness(page, options)
  if (options.storage) {
    const entries = Object.entries(options.storage)
    await page.addInitScript((pairs) => {
      for (const [k, v] of pairs)
        localStorage.setItem(k, v)
    }, entries)
  }
  await page.goto(MASTER_URL)
  /** 等首屏：根目录首项（文件夹「动漫」）出现即列表已渲染 */
  await expect(row(page, '动漫').first()).toBeVisible()
}

/** 文件行（data-ui-collection-selection-key=统一文件/目录 ID，见 useFileList.itemProps） */
export function rows(page: Page) {
  return page.locator('[data-ui-collection-selection-key]')
}

/** 按名称定位文件行（FileItemContent 以 span[title] 承载文件名） */
export function row(page: Page, name: string) {
  return page.locator(`[data-ui-collection-selection-key]:has(span[title="${name}"])`)
}

/** 顶栏（UI Header 的 @container 外壳） */
export function header(page: Page) {
  return page.locator('[data-ui-header-content]')
}

/**
 * 桌面顶栏按钮序：搜索 / 新建 / 标签 / 筛选 / 排序 / 页大小 / 视图切换。
 * 窄屏只保留搜索 / 新建 / 更多，不使用此序号常量。
 */
export const HEADER_BTN = { search: 0, newFolder: 1, tags: 2, filter: 3, sort: 4, pageSize: 5, view: 6 } as const

export function headerBtn(page: Page, index: number) {
  /** 前两个按钮为返回上级目录和路径入口。 */
  return header(page).getByRole('button').nth(index + 2)
}

/** 元素下方到最近垂直裁切边界的可绘制空间 */
export function shadowClearance(element: Locator) {
  return element.evaluate((node) => {
    const box = node.getBoundingClientRect()
    const clearances = [window.innerHeight - box.bottom]

    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'visible')
        continue
      clearances.push(parent.getBoundingClientRect().bottom - box.bottom)
    }

    return Math.min(...clearances)
  })
}

/** 记录匹配请求（URL + method + postData），在触发动作前调用 */
export function record(page: Page, match: RegExp) {
  const reqs: { url: URL, method: string, postData: string | null }[] = []
  page.on('request', (req: Request) => {
    if (match.test(req.url()))
      reqs.push({ url: new URL(req.url()), method: req.method(), postData: req.postData() })
  })
  return reqs
}

/** teleported 下拉/右键菜单（Popup 材质由外层承载，菜单语义在内层）。 */
export function menu(page: Page) {
  return page.locator(
    '[data-ui-popup].ui-glass-floating.menu, [data-ui-popup].ui-glass-floating > .menu',
  )
}
